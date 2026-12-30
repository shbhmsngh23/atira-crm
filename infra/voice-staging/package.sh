#!/bin/bash
set -eu
agents="${1:?Provide the tested Agents checkout}"
out="${2:?Provide absolute output zip path}"
test ! -e "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
set -o pipefail
git -C "$agents" archive HEAD api | tar -xf - -C "$tmp"
mkdir "$tmp/pipecat"
git -C "$agents/pipecat" archive HEAD src pyproject.toml README.md LICENSE | tar -xf - -C "$tmp/pipecat"
git archive HEAD src/lib/voice/envelope.ts supabase/migrations/055_voice_pilot.sql infra/rollback/055_voice_pilot.sql tests/voice-wallet.mjs | tar -xf - -C "$tmp"
cp -R infra/voice-staging "$tmp/infra/"
(cd "$tmp" && zip -q -r "$out" . -x '*.env*' 'api/assets/*' 'api/native/*' '*.pem' '*.key' '*.wav' '*.mp3')
