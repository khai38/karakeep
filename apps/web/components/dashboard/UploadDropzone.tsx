"use client";

import React, { useCallback, useState } from "react";
import { toast } from "@/components/ui/sonner";
import { BOOKMARK_DRAG_MIME } from "@/lib/bookmark-drag";
import useUpload from "@/lib/hooks/upload-file";
import { useTranslation } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";
import { TRPCClientError } from "@trpc/client";
import DropZone from "react-dropzone";

import { useCreateBookmarkWithPostHook } from "@karakeep/shared-react/hooks/bookmarks";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import LoadingSpinner from "../ui/spinner";
import BookmarkSavedToast from "../utils/BookmarkSavedToast";

export function useUploadAsset() {
  const { t } = useTranslation();
  const { mutateAsync: createBookmark } = useCreateBookmarkWithPostHook({
    onSuccess: (resp) => {
      if (resp.alreadyExists) {
        toast({
          description: <BookmarkSavedToast bookmarkId={resp.id} />,
          variant: "default",
        });
      } else {
        toast({ description: t("toasts.bookmarks.uploaded") });
      }
    },
    onError: () => {
      toast({
        description: t("toasts.bookmarks.upload_failed"),
        variant: "destructive",
      });
    },
  });

  const pendingVisibility: { current: "private" | "community" | undefined } =
    React.useRef(undefined);
  const { mutateAsync: runUploadAsset } = useUpload({
    onSuccess: async (resp) => {
      const assetType =
        resp.contentType === "application/pdf" ? "pdf" : "image";
      await createBookmark({
        ...resp,
        type: BookmarkTypes.ASSET,
        assetType,
        source: "web",
        visibility: pendingVisibility.current,
      });
    },
    onError: (err, req) => {
      toast({
        description: `${req.name}: ${err.error}`,
        variant: "destructive",
      });
    },
  });

  return useCallback(
    async (file: File, visibility?: "private" | "community") => {
      // Handle markdown files as text bookmarks
      if (file.type === "text/markdown" || file.name.endsWith(".md")) {
        try {
          const content = await file.text();
          await createBookmark({
            type: BookmarkTypes.TEXT,
            text: content,
            title: file.name.replace(/\.md$/i, ""), // Remove .md extension from title
            source: "web",
            visibility,
          });
        } catch {
          toast({
            description: `${file.name}: ${t("toasts.bookmarks.markdown_read_failed")}`,
            variant: "destructive",
          });
        }
      } else {
        pendingVisibility.current = visibility;
        return runUploadAsset(file);
      }
    },
    [runUploadAsset, createBookmark],
  );
}

function useUploadAssets({
  onFileUpload,
  onFileError,
  onAllUploaded,
}: {
  onFileUpload: () => void;
  onFileError: (name: string, e: Error) => void;
  onAllUploaded: () => void;
}) {
  const runUpload = useUploadAsset();

  return async (files: File[], visibility?: "private" | "community") => {
    if (files.length == 0) {
      return;
    }
    for (const file of files) {
      try {
        await runUpload(file, visibility);
        onFileUpload();
      } catch (e) {
        if (e instanceof TRPCClientError || e instanceof Error) {
          onFileError(file.name, e);
        }
      }
    }
    onAllUploaded();
  };
}

export default function UploadDropzone({
  children,
}: {
  children: React.ReactNode;
}) {
  const [numUploading, setNumUploading] = useState(0);
  const { t } = useTranslation();
  const [numUploaded, setNumUploaded] = useState(0);
  const uploadAssets = useUploadAssets({
    onFileUpload: () => {
      setNumUploaded((c) => c + 1);
    },
    onFileError: () => {
      setNumUploaded((c) => c + 1);
    },
    onAllUploaded: () => {
      setNumUploading(0);
      setNumUploaded(0);
      return;
    },
  });

  const [isDragging, setDragging] = useState(false);
  const [savePrivate, setSavePrivate] = useState(false);
  const visibility = savePrivate
    ? ("private" as const)
    : ("community" as const);
  const onDrop = (acceptedFiles: File[]) => {
    uploadAssets(acceptedFiles, visibility);
    setNumUploading(acceptedFiles.length);
    setDragging(false);
  };

  return (
    <DropZone
      noClick
      onDrop={onDrop}
      onDragEnter={(e) => {
        // Don't show overlay for internal bookmark card drags
        if (!e.dataTransfer.types.includes(BOOKMARK_DRAG_MIME)) {
          setDragging(true);
        }
      }}
      onDragLeave={() => setDragging(false)}
    >
      {({ getRootProps, getInputProps }) => (
        <div {...getRootProps()}>
          <input {...getInputProps()} hidden />
          <div
            className={cn(
              "fixed inset-0 z-50 flex h-full w-full items-center justify-center bg-gray-200 opacity-90",
              isDragging || numUploading > 0 ? undefined : "hidden",
            )}
          >
            {numUploading > 0 ? (
              <div className="flex items-center justify-center gap-2">
                <p className="text-2xl font-bold text-gray-700">
                  Uploading {numUploaded} / {numUploading}
                </p>
                <LoadingSpinner />
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2">
                <p className="text-2xl font-bold text-gray-700">
                  {t("editor.drop_files")}
                </p>
                <label className="flex cursor-pointer items-center gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    checked={savePrivate}
                    onChange={(e) => setSavePrivate(e.target.checked)}
                  />
                  {t("community.save_private")}
                </label>
              </div>
            )}
          </div>
          {children}
        </div>
      )}
    </DropZone>
  );
}
