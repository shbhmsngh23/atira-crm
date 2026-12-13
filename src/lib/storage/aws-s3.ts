import "server-only";

import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export type MediaBucket = "chat-media" | "flow-media" | "avatars";

const bucketEnv: Record<MediaBucket, string> = {
  "chat-media": "S3_CHAT_MEDIA_BUCKET",
  "flow-media": "S3_FLOW_MEDIA_BUCKET",
  avatars: "S3_AVATARS_BUCKET",
};

let client: S3Client | undefined;
export function s3Client(): S3Client {
  client ??= new S3Client({ region: process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION });
  return client;
}

export function s3Bucket(name: MediaBucket): string {
  const value = process.env[bucketEnv[name]];
  if (!value) throw new Error(`${bucketEnv[name]} is not configured.`);
  return value;
}

export function mediaRouteUrl(bucket: MediaBucket, key: string): string {
  const query = new URLSearchParams({ bucket, key });
  return `/api/media?${query.toString()}`;
}

export async function putMediaObject(args: {
  bucket: MediaBucket;
  key: string;
  body: Uint8Array;
  contentType: string;
}): Promise<void> {
  await s3Client().send(new PutObjectCommand({
    Bucket: s3Bucket(args.bucket),
    Key: args.key,
    Body: args.body,
    ContentType: args.contentType,
    ServerSideEncryption: "AES256",
  }));
}

export async function deleteMediaObject(bucket: MediaBucket, key: string): Promise<void> {
  await s3Client().send(new DeleteObjectCommand({ Bucket: s3Bucket(bucket), Key: key }));
}

export async function getMediaObject(bucket: MediaBucket, key: string) {
  return s3Client().send(new GetObjectCommand({ Bucket: s3Bucket(bucket), Key: key }));
}

/** Temporary URL for Meta's fetch-on-send API. Never persist this URL. */
export async function signMediaForDelivery(bucket: MediaBucket, key: string): Promise<string> {
  return getSignedUrl(
    s3Client(),
    new GetObjectCommand({ Bucket: s3Bucket(bucket), Key: key }),
    { expiresIn: 15 * 60 },
  );
}

export function createS3MirrorStorage() {
  return {
    from(bucket: string) {
      if (bucket !== "chat-media") throw new Error("Unsupported mirror bucket.");
      return {
        async upload(key: string, body: Uint8Array | Buffer, options: { contentType: string; cacheControl: string; upsert: boolean }) {
          try {
            await putMediaObject({ bucket, key, body: new Uint8Array(body), contentType: options.contentType });
            return { error: null };
          } catch (error) {
            return { error: { message: error instanceof Error ? error.message : "S3 upload failed." } };
          }
        },
        getPublicUrl(key: string) {
          return { data: { publicUrl: mediaRouteUrl(bucket, key) } };
        },
      };
    },
  };
}
