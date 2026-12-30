"use client";

import { useQuery } from "@tanstack/react-query";
import { FileText, ImageIcon, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { bffFetchBlob } from "@/lib/bff-client";
import { getErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

export function FilePreview({
  fileId,
  filename,
  mimeType,
  projectId,
  status,
  className,
}: {
  fileId: string;
  filename: string;
  mimeType: string;
  projectId: string | null | undefined;
  status: string;
  className?: string;
}) {
  const isImage = mimeType.startsWith("image/");
  const isPdf = mimeType === "application/pdf";
  const canPreview = Boolean(projectId) && (isImage || isPdf) && status === "READY";

  const previewQuery = useQuery({
    queryKey: ["file-preview", projectId, fileId],
    queryFn: () =>
      bffFetchBlob(`/files/${fileId}/download?representation=primary`, {
        projectId,
      }),
    enabled: canPreview,
    retry: false,
    staleTime: 60_000,
  });

  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!previewQuery.data?.blob) {
      setUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(previewQuery.data.blob);
    setUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [previewQuery.data]);

  if (!canPreview) {
    return (
      <div
        className={cn(
          "flex min-h-64 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-500",
          className,
        )}
      >
        {isImage ? (
          <ImageIcon className="h-8 w-8 text-slate-300" />
        ) : (
          <FileText className="h-8 w-8 text-slate-300" />
        )}
        <p>Vista previa no disponible para este tipo de archivo.</p>
        <p className="text-xs text-slate-400">
          Puedes descargarlo para revisar su contenido.
        </p>
      </div>
    );
  }

  if (previewQuery.isLoading) {
    return (
      <div
        className={cn(
          "flex min-h-64 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 text-sm text-slate-500",
          className,
        )}
      >
        <Loader2 className="h-4 w-4 animate-spin" />
        Cargando vista previa…
      </div>
    );
  }

  if (previewQuery.isError) {
    return (
      <div
        className={cn(
          "flex min-h-64 flex-col items-center justify-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-6 text-center text-sm text-amber-800",
          className,
        )}
      >
        <ImageIcon className="h-7 w-7 text-amber-500" />
        <p>No se pudo cargar la vista previa.</p>
        <p className="text-xs text-amber-700">
          {getErrorMessage(previewQuery.error)}
        </p>
      </div>
    );
  }

  if (!url) {
    return null;
  }

  if (isPdf) {
    return (
      <iframe
        src={url}
        title={`Vista previa de ${filename}`}
        className={cn(
          "h-[480px] w-full rounded-lg border border-slate-200 bg-white",
          className,
        )}
      />
    );
  }

  return (
    <div
      className={cn(
        "flex min-h-64 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-[repeating-conic-gradient(#f1f5f9_0%_25%,#ffffff_0%_50%)] bg-[length:20px_20px] p-3",
        className,
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt={`Vista previa de ${filename}`}
        className="max-h-[460px] max-w-full object-contain"
      />
    </div>
  );
}
