"use client";

import { useQuery } from "@tanstack/react-query";
import { FileText, ImageIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { bffFetchBlob } from "@/lib/bff-client";
import { cn } from "@/lib/utils";

export function FileThumbnail({
  fileId,
  filename,
  mimeType,
  projectId,
  status,
  hasThumbnail,
  className,
}: {
  fileId: string;
  filename: string;
  mimeType: string;
  projectId: string | null | undefined;
  status?: string;
  hasThumbnail: boolean;
  className?: string;
}) {
  const isImage = mimeType.startsWith("image/");
  const canLoad =
    Boolean(projectId) &&
    isImage &&
    hasThumbnail &&
    status !== "DELETED" &&
    status !== "FAILED";

  const thumbnailQuery = useQuery({
    queryKey: ["thumbnail", projectId, fileId],
    queryFn: () => bffFetchBlob(`/files/${fileId}/thumbnail`, { projectId }),
    enabled: canLoad,
    retry: false,
    staleTime: 5 * 60_000,
  });

  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!thumbnailQuery.data?.blob) {
      setUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(thumbnailQuery.data.blob);
    setUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [thumbnailQuery.data]);

  if (url) {
    return (
      <div
        className={cn(
          "h-10 w-10 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100",
          className,
        )}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={url}
          alt={`Miniatura de ${filename}`}
          className="h-full w-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-400",
        className,
      )}
    >
      {isImage ? <ImageIcon className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
    </div>
  );
}
