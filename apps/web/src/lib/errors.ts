import { ApiClientError } from "./bff-client";

const MESSAGES: Record<string, string> = {
  INVALID_CREDENTIALS: "Correo electrónico o contraseña incorrectos.",
  VALIDATION_ERROR: "Revisa los datos ingresados: hay campos inválidos.",
  INVALID_JSON: "La solicitud no tiene un formato válido.",
  SESSION_REQUIRED: "Tu sesión expiró. Inicia sesión nuevamente.",
  SESSION_EXPIRED: "Tu sesión expiró. Inicia sesión nuevamente.",
  AUTH_REQUIRED: "Tu sesión expiró. Inicia sesión nuevamente.",
  TOKEN_EXPIRED: "Tu sesión expiró. Inicia sesión nuevamente.",
  TOKEN_REVOKED: "Tu sesión expiró. Inicia sesión nuevamente.",
  INVALID_TOKEN: "Tu sesión no es válida. Inicia sesión nuevamente.",
  FORBIDDEN: "No tienes permisos para realizar esta acción.",
  INSUFFICIENT_PROJECT_ROLE: "Tu rol en este proyecto no permite esta acción.",
  PROJECT_ACCESS_DENIED: "No tienes acceso a este proyecto.",
  PROJECT_SUSPENDED: "El proyecto está suspendido; solo permite lectura.",
  PROJECT_ARCHIVED: "El proyecto está archivado; no permite modificaciones.",
  PROJECT_ID_REQUIRED: "Selecciona un proyecto.",
  PROJECT_NOT_FOUND: "Proyecto no encontrado.",
  FILE_NOT_FOUND: "Archivo no encontrado.",
  FILE_NOT_READY: "El archivo no está listo para esta operación.",
  FILE_TOO_LARGE: "El archivo excede el tamaño máximo permitido.",
  UNSUPPORTED_MEDIA_TYPE: "El tipo de archivo no está permitido.",
  INVALID_IMAGE: "La imagen no se pudo procesar o no es válida.",
  IMAGE_TOO_LARGE: "La imagen supera el límite máximo de píxeles.",
  ANIMATED_IMAGE_UNSUPPORTED: "Las imágenes animadas no están soportadas.",
  OPTIMIZATION_TIMEOUT: "La optimización excedió el tiempo máximo permitido.",
  OPTIMIZATION_BUSY: "El laboratorio está ocupado. Intenta nuevamente en unos segundos.",
  PREVIEW_CAPACITY_EXCEEDED: "Capacidad de previews temporales agotada. Intenta nuevamente.",
  PREVIEW_NOT_FOUND: "El preview temporal expiró o no está disponible.",
  REPRESENTATION_NOT_FOUND: "La representación solicitada no está disponible.",
  STORAGE_OBJECT_NOT_FOUND: "El objeto no existe en el almacenamiento.",
  STORAGE_DOWNLOAD_FAILED: "No se pudo descargar el archivo desde el almacenamiento.",
  STORAGE_SIGNED_URL_FAILED: "No se pudo generar la URL firmada.",
  INVALID_METADATA: "Los metadatos deben ser un objeto JSON válido.",
  METADATA_TOO_LARGE: "Los metadatos exceden el tamaño permitido.",
  INVALID_CATEGORY: "La categoría debe usar minúsculas, números y guion bajo.",
  INVALID_EXTERNAL_REFERENCE: "Una referencia externa tiene un formato inválido.",
  EMPTY_FILE: "El archivo está vacío.",
  INVALID_PROFILE: "El perfil seleccionado no corresponde a optimización de imágenes.",
  API_KEY_NOT_FOUND: "API Key no encontrada.",
  PROJECT_INACTIVE: "El proyecto no está activo para esta operación.",
  RATE_LIMITED: "Demasiadas solicitudes. Espera un momento antes de reintentar.",
  CSRF_REJECTED: "Solicitud rechazada por seguridad. Recarga la página.",
  NETWORK_ERROR: "No se pudo conectar con el servidor. Verifica tu conexión.",
  API_UNAVAILABLE: "No se pudo conectar con la API de UNYX Storage.",
  AUTH_BACKEND_UNAVAILABLE: "No se pudo conectar con el servicio de autenticación.",
  NOT_FOUND: "Recurso no encontrado.",
};

export function getErrorMessage(error: unknown): string {
  if (error instanceof ApiClientError) {
    return MESSAGES[error.code] ?? error.message ?? "Ocurrió un error.";
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return "Ocurrió un error inesperado.";
}

export function isSessionError(error: unknown): boolean {
  return (
    error instanceof ApiClientError &&
    (error.status === 401 || error.code === "SESSION_EXPIRED")
  );
}
