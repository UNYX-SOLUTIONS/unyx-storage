import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function formatBytes(value: string | number | bigint | null | undefined): string {
  if (value === null || value === undefined || value === "") {
    return "—";
  }
  const bytes = typeof value === "bigint" ? Number(value) : Number(value);
  if (!Number.isFinite(bytes)) {
    return String(value);
  }
  const sign = bytes < 0 ? "-" : "";
  const absolute = Math.abs(bytes);
  if (absolute < 1024) {
    return `${sign}${absolute} B`;
  }
  const units = ["KB", "MB", "GB", "TB"];
  let size = absolute / 1024;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }
  const decimals = size >= 100 ? 0 : size >= 10 ? 1 : 2;
  return `${sign}${size.toFixed(decimals)} ${units[unitIndex]}`;
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) {
    return "—";
  }
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
  return new Intl.DateTimeFormat("es-EC", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function formatDate(value: string | Date | null | undefined): string {
  if (!value) {
    return "—";
  }
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
  return new Intl.DateTimeFormat("es-EC", { dateStyle: "medium" }).format(date);
}

export function formatPercent(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") {
    return "—";
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return "—";
  }
  return `${numeric.toFixed(2)}%`;
}

export const CATEGORY_LABELS: Record<string, string> = {
  product_image: "Imagen de producto",
  payment_receipt: "Comprobante de pago",
  delivery_photo: "Foto de entrega",
  delivery_signature: "Firma de recepción",
  warehouse_evidence: "Evidencia de bodega",
  damage_evidence: "Evidencia de daño",
  invoice: "Factura",
  credit_document: "Documento de crédito",
  technical_sheet: "Ficha técnica",
  catalog: "Catálogo",
  general_document: "Documento general",
};

export function categoryLabel(category: string): string {
  return CATEGORY_LABELS[category] ?? category;
}

export const STATUS_LABELS: Record<string, string> = {
  PENDING: "Pendiente",
  READY: "Listo",
  FAILED: "Fallido",
  DELETING: "Eliminando",
  DELETED: "Eliminado",
};

export const OPTIMIZATION_STATUS_LABELS: Record<string, string> = {
  NOT_REQUIRED: "No requerida",
  OPTIMIZED: "Optimizado",
  SKIPPED_NO_BENEFIT: "Sin beneficio",
  FALLBACK_ORIGINAL: "Original (fallback)",
  FAILED: "Fallido",
};

export const POLICY_LABELS: Record<string, string> = {
  OPTIMIZED_ONLY: "Solo optimizado",
  KEEP_ORIGINAL: "Conservar original",
  ORIGINAL_ONLY: "Solo original",
};

export const PROJECT_ROLE_LABELS: Record<string, string> = {
  OWNER: "Propietario",
  MANAGER: "Gestor",
  READER: "Lector",
};

export const USER_ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: "Super administrador",
  ADMIN: "Administrador",
  VIEWER: "Lector",
};

export const SCOPE_LABELS: Record<string, string> = {
  "files:upload": "Subir archivos",
  "files:read": "Leer / descargar",
  "files:list": "Listar archivos",
  "files:delete": "Eliminar archivos",
  "files:metadata": "Editar metadatos",
  "files:signed-url": "URLs firmadas",
  "storage:stats": "Estadísticas",
};

export const PROJECT_STATUS_LABELS: Record<string, string> = {
  ACTIVE: "Activo",
  SUSPENDED: "Suspendido",
  ARCHIVED: "Archivado",
};
