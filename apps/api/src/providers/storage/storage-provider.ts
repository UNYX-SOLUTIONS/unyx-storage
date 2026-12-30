import type { Readable } from "node:stream";
import type {
  DownloadOptions,
  DownloadResult,
  SignedUrlOptions,
  SignedUrlResult,
  StorageListOptions,
  StorageListResult,
  StorageMetadata,
  StorageObject,
  StorageProviderName,
  UploadOptions,
} from "@unyx/shared";

/**
 * Contrato de almacenamiento de objetos independiente del proveedor.
 * Las implementaciones concretas (R2StorageProvider en S02, futuros
 * LocalStorageProvider, MinIO u otros compatibles S3) deben respetarlo sin
 * filtrar detalles del SDK subyacente a la lógica de negocio.
 */
export interface StorageProvider {
  readonly name: StorageProviderName;

  upload(
    key: string,
    body: Readable | Uint8Array,
    options?: UploadOptions,
  ): Promise<StorageObject>;

  download(key: string, options?: DownloadOptions): Promise<DownloadResult>;

  /**
   * Elimina únicamente el Object Key indicado. La operación es idempotente:
   * eliminar un objeto inexistente no se considera un error.
   */
  delete(key: string): Promise<void>;

  exists(key: string): Promise<boolean>;

  getMetadata(key: string): Promise<StorageMetadata>;

  list(options?: StorageListOptions): Promise<StorageListResult>;

  createSignedUploadUrl(
    key: string,
    options?: SignedUrlOptions,
  ): Promise<SignedUrlResult>;

  createSignedDownloadUrl(
    key: string,
    options?: SignedUrlOptions,
  ): Promise<SignedUrlResult>;

  /** Libera clientes/recursos del proveedor si la implementación los mantiene. */
  destroy?(): void;
}
