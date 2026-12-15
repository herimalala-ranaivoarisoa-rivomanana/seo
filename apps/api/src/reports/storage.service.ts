import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { APP_CONFIG, type AppConfig } from "../config/configuration.js";

/**
 * S3/MinIO object storage for generated reports (Module 5).
 * Bucket is ensured lazily on first write; downloads use short-lived
 * presigned GET URLs so object keys are never exposed directly.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly client: S3Client;
  private bucketPromise: Promise<void> | null = null;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.client = new S3Client({
      endpoint: this.config.S3_ENDPOINT,
      region: this.config.S3_REGION,
      forcePathStyle: this.config.S3_FORCE_PATH_STYLE === "true",
      credentials: {
        accessKeyId: this.config.S3_ACCESS_KEY,
        secretAccessKey: this.config.S3_SECRET_KEY,
      },
    });
  }

  private async ensureBucket(): Promise<void> {
    // Memoized promise: parallel report jobs share one initialization and
    // the loser of a create race treats already-exists as success.
    this.bucketPromise ??= (async () => {
      try {
        await this.client.send(new HeadBucketCommand({ Bucket: this.config.S3_BUCKET }));
      } catch {
        try {
          await this.client.send(new CreateBucketCommand({ Bucket: this.config.S3_BUCKET }));
          this.logger.log(`Created report bucket ${this.config.S3_BUCKET}`);
        } catch (error) {
          const code = (error as { name?: string })?.name ?? "";
          if (code !== "BucketAlreadyOwnedByYou" && code !== "BucketAlreadyExists") throw error;
        }
      }
    })();
    return this.bucketPromise;
  }

  /** Uploads a generated report file and returns its object key. */
  async putObject(key: string, body: Buffer, contentType: string): Promise<string> {
    await this.ensureBucket();
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.config.S3_BUCKET,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
    return key;
  }

  /** Mints a short-lived presigned download URL for a stored object. */
  async presignDownload(key: string, downloadName?: string): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.config.S3_BUCKET,
      Key: key,
      ...(downloadName ? { ResponseContentDisposition: `attachment; filename="${downloadName}"` } : {}),
    });
    return getSignedUrl(this.client, command, { expiresIn: 3_600 });
  }
}
