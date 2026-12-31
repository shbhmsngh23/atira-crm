#!/bin/bash
# Read-only checks for the Mumbai production stack. Never fetch runtime secrets.
set -euo pipefail
export AWS_PAGER=""
export AWS_REGION=ap-south-1
export AWS_DEFAULT_REGION=ap-south-1
export AWS_PROFILE="${AWS_PROFILE:-atiralabs}"
stack=atira-crm-prod
expected_tag="${1:?Pass the expected ECR release tag}"
[[ "$expected_tag" =~ ^release-[0-9]{14}-[0-9]+$ ]] || { echo 'Invalid release tag' >&2; exit 2; }
check_equal() {
  if [[ "$1" != "$2" ]]; then
    printf 'FAIL %s (expected %s, got %s)\n' "$3" "$2" "$1" >&2
    exit 1
  fi
  printf 'PASS %s\n' "$3"
}
check_equal "$(aws sts get-caller-identity --query Account --output text)" 426714791426 'AWS account'
stack_query() {
  aws cloudformation describe-stacks --stack-name "$stack" --query "Stacks[0].$1" --output text
}
check_equal "$(stack_query StackStatus)" UPDATE_COMPLETE 'CloudFormation update'
image="426714791426.dkr.ecr.ap-south-1.amazonaws.com/atira-crm:$expected_tag"
check_equal "$(stack_query 'Parameters[?ParameterKey==`AppImage`].ParameterValue | [0]')" "$image" 'Stack image'
check_equal "$(stack_query 'Parameters[?ParameterKey==`CronScheduleState`].ParameterValue | [0]')" ENABLED 'Scheduler configuration'
# CloudFormation can complete while ECS still drains the previous deployment.
aws ecs wait services-stable --cluster "$stack-cluster" --services "$stack-service"
service=$(aws ecs describe-services --cluster "$stack-cluster" --services "$stack-service" --query 'services[0].[taskDefinition,runningCount,desiredCount,pendingCount,length(deployments),deployments[0].rolloutState]' --output text)
read -r task running desired pending deployments state <<< "$service"
[[ "$desired" =~ ^[1-9][0-9]*$ ]] || { echo 'No desired tasks' >&2; exit 1; }
check_equal "$running/$pending/$deployments/$state" "$desired/0/1/COMPLETED" 'ECS steady state'
actual=$(aws ecs describe-task-definition --task-definition "$task" --query 'taskDefinition.containerDefinitions[].image' --output text)
case $'\t'"$actual"$'\t' in
  *$'\t'"$image"$'\t'*) echo 'PASS ECS image' ;;
  *) echo 'FAIL unexpected image in live task' >&2; exit 1 ;;
esac
group=$(aws cloudformation describe-stack-resource --stack-name "$stack" --logical-resource-id TargetGroup --query StackResourceDetail.PhysicalResourceId --output text)
healthy=$(aws elbv2 describe-target-health --target-group-arn "$group" --query 'length(TargetHealthDescriptions[?TargetHealth.State==`healthy`])' --output text)
check_equal "$healthy" "$desired" 'Load balancer targets'
http_status() {
  curl --silent --show-error --connect-timeout 5 --max-time 15 --output /dev/null --write-out '%{http_code}' "https://chat.atiralabs.com$1"
}
check_equal "$(http_status /login)" 200 'Public login page'
check_equal "$(http_status /api/billing)" 401 'Billing requires authentication'
check_equal "$(http_status /api/meta/human-agent)" 401 'Human Agent requires authentication'
check_equal "$(http_status /api/commerce/connections)" 401 'Contact connections require authentication'
if [[ "$(stack_query 'Parameters[?ParameterKey==`EnableConnectorOAuth`].ParameterValue | [0]')" == true ]]; then
  binding=$(aws ecs describe-task-definition --task-definition "$task" --query "length(taskDefinition.containerDefinitions[].secrets[] | [?name=='CONNECTOR_OAUTH_JSON'])" --output text)
  check_equal "$binding" 1 'OAuth secret bound to one container'
  redirect=$(curl --silent --show-error --connect-timeout 5 --max-time 15 --output /dev/null --write-out '%{http_code} %{redirect_url}' 'https://chat.atiralabs.com/api/commerce/connections/callback')
  check_equal "$redirect" '307 https://chat.atiralabs.com/commerce?connector=failed' 'Unsigned OAuth callback rejected'
fi
