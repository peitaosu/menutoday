"use client";

import React, { useState } from "react";
import { ImagePlus, X } from "lucide-react";
import { getPhotoUrl, uploadPhotos, type UploadedPhotoDescriptor } from "@menu-today/api-client";
import { useTranslations } from "next-intl";

export function PhotoDropzone({
  photos,
  onPhotosChange,
  onError
}: {
  photos: UploadedPhotoDescriptor[];
  onPhotosChange: (photos: UploadedPhotoDescriptor[]) => void;
  onError: (message: string) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const t = useTranslations();

  const upload = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    setUploading(true);
    const res = await uploadPhotos(list);
    setUploading(false);
    if (res.ok) {
      onPhotosChange([...photos, ...res.photos]);
    } else {
      onError(res.error ?? t("photos.upload_failed"));
    }
  };

  const hasPhotos = photos.length > 0;

  const dropHandlers = {
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      setDragging(true);
    },
    onDragLeave: () => setDragging(false),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setDragging(false);
      void upload(e.dataTransfer.files);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {photos.map((p) => (
        <div key={p.sha256} className="relative">
          <img
            src={getPhotoUrl(p.thumb_path)}
            alt=""
            className="w-16 h-16 rounded object-cover border border-base-300"
          />
          <button
            type="button"
            onClick={() => onPhotosChange(photos.filter((x) => x.sha256 !== p.sha256))}
            className="btn btn-xs btn-circle absolute -top-1.5 -right-1.5"
            aria-label={t("photos.remove")}
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      ))}
      <label
        {...dropHandlers}
        className={
          hasPhotos
            ? `w-16 h-16 rounded border border-dashed flex flex-col items-center justify-center cursor-pointer transition-colors ${
                dragging ? "border-primary bg-secondary" : "border-base-300 hover:border-primary"
              }`
            : `w-full rounded-lg border border-dashed p-6 flex flex-col items-center justify-center gap-1.5 text-center text-sm cursor-pointer transition-colors ${
                dragging ? "border-primary bg-secondary" : "border-base-300 hover:border-primary"
              }`
        }
      >
        {uploading ? (
          <span className="loading loading-spinner loading-sm text-primary" />
        ) : (
          <ImagePlus className={`opacity-60 ${hasPhotos ? "w-5 h-5" : "w-6 h-6"}`} />
        )}
        {!hasPhotos && !uploading && (
          <>
            <span>{t("photos.drop_hint")}</span>
            <span className="text-xs opacity-60">{t("photos.drop_subhint")}</span>
          </>
        )}
        <input
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            void upload(e.target.files ?? []);
            e.target.value = "";
          }}
        />
      </label>
    </div>
  );
}