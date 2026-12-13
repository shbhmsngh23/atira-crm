import { NextResponse } from "next/server";
import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { deleteMediaObject, getMediaObject, mediaRouteUrl, putMediaObject, s3Bucket, type MediaBucket } from "@/lib/storage/aws-s3";
import { buildMediaPath, MEDIA_MAX_BYTES } from "@/lib/storage/upload-media";
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 30;

const allowedBuckets = new Set<MediaBucket>(["chat-media", "flow-media", "avatars"]);
const allowedTypes = new Set([
  "image/jpeg", "image/png", "image/webp", "image/gif",
  "video/mp4", "video/3gpp", "audio/ogg", "audio/mpeg", "audio/mp4",
  "application/pdf", "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/plain",
]);

function parseBucket(value: string | null): MediaBucket | null {
  return value && allowedBuckets.has(value as MediaBucket) ? value as MediaBucket : null;
}

function canAccess(bucket: MediaBucket, key: string, accountId: string, userId: string) {
  if (bucket === "avatars") return key.startsWith(`${userId}/`);
  return key.startsWith(`account-${accountId}/`);
}

export async function POST(request: Request) {
  try {
    const { accountId, userId, role } = await getCurrentAccount();
    const limit = await checkRateLimit(`media-upload:${userId}`, RATE_LIMITS.media);
    if (!limit.success) return rateLimitResponse(limit);
    const form = await request.formData();
    const bucket = parseBucket(String(form.get("bucket") ?? ""));
    const file = form.get("file");
    if (!bucket || !(file instanceof File)) {
      return NextResponse.json({ error: "A supported bucket and file are required." }, { status: 400 });
    }
    if (bucket !== "avatars" && !["owner", "admin", "agent"].includes(role)) {
      return NextResponse.json({ error: "You cannot upload to this media bucket." }, { status: 403 });
    }
    const fileLimit = bucket === "avatars" ? 2 * 1024 * 1024 : file.type.toLowerCase().startsWith("image/") ? 5 * 1024 * 1024 : MEDIA_MAX_BYTES;
    if (file.size === 0 || file.size > fileLimit || !allowedTypes.has(file.type.toLowerCase())) {
      return NextResponse.json({ error: "File type or size is not allowed." }, { status: 415 });
    }
    const key = bucket === "avatars"
      ? `${userId}/avatar-${Date.now()}-${crypto.randomUUID()}.${file.name.split(".").pop()?.replace(/[^a-zA-Z0-9]/g, "") || "bin"}`
      : buildMediaPath(accountId, file.name);
    await putMediaObject({ bucket, key, body: new Uint8Array(await file.arrayBuffer()), contentType: file.type.toLowerCase() });
    const url = bucket === "flow-media"
      ? `https://${s3Bucket(bucket)}.s3.${process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION}.amazonaws.com/${key.split("/").map(encodeURIComponent).join("/")}`
      : mediaRouteUrl(bucket, key);
    return NextResponse.json({ url, path: key });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function GET(request: Request) {
  try {
    const { supabase, accountId, userId } = await getCurrentAccount();
    const url = new URL(request.url);
    const bucket = parseBucket(url.searchParams.get("bucket"));
    const key = url.searchParams.get("key") ?? "";
    if (!bucket || !key || key.includes("..") || key.startsWith("/")) {
      return NextResponse.json({ error: "Media not found." }, { status: 404 });
    }
    let allowed = canAccess(bucket, key, accountId, userId);
    if (bucket === "avatars") {
      const avatarOwnerId = key.split("/")[0];
      const { data: avatarOwner } = await supabase
        .from("profiles")
        .select("account_id")
        .eq("user_id", avatarOwnerId)
        .maybeSingle();
      allowed = Boolean(avatarOwner?.account_id === accountId);
    }
    if (!allowed) {
      return NextResponse.json({ error: "Media not found." }, { status: 404 });
    }
    // Stream through the app for authenticated views. Flow assets are intentionally
    // public because Meta fetches their URLs asynchronously after configuration.
    const object = await getMediaObject(bucket, key);
    if (!object.Body) return NextResponse.json({ error: "Media not found." }, { status: 404 });
    return new Response(object.Body.transformToWebStream(), {
      headers: {
        "Content-Type": object.ContentType ?? "application/octet-stream",
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof Error && error.name === "NoSuchKey") {
      return NextResponse.json({ error: "Media not found." }, { status: 404 });
    }
    return toErrorResponse(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const { accountId, userId, role } = await getCurrentAccount();
    const url = new URL(request.url);
    const bucket = parseBucket(url.searchParams.get("bucket"));
    const key = url.searchParams.get("key") ?? "";
    if (!bucket || !key || key.includes("..") || !canAccess(bucket, key, accountId, userId)) {
      return NextResponse.json({ error: "Media not found." }, { status: 404 });
    }
    if (bucket !== "avatars" && role === "viewer") {
      return NextResponse.json({ error: "You cannot delete this media." }, { status: 403 });
    }
    await deleteMediaObject(bucket, key);
    return NextResponse.json({ success: true });
  } catch (error) {
    return toErrorResponse(error);
  }
}
