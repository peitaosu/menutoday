"use client";

import React, { useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Camera, ImagePlus, X } from "lucide-react";
import { getPhotoUrl, uploadPhotos, type UploadedPhotoDescriptor } from "@menu-today/api-client";
import { useTranslations } from "next-intl";

export function PhotoDropzone({
  photos,
  onPhotosChange,
  onUploadingChange,
  onError,
  maxPhotos,
  disabled = false,
  children
}: {
  photos: UploadedPhotoDescriptor[];
  onPhotosChange: React.Dispatch<React.SetStateAction<UploadedPhotoDescriptor[]>>;
  onUploadingChange: (pending: boolean) => void;
  onError: (message: string) => void;
  maxPhotos?: number;
  disabled?: boolean;
  children?: React.ReactNode;
}) {
  const [dragging, setDragging] = useState(false);
  const [pending, setPending] = useState<File[][]>([]);
  const [failed, setFailed] = useState<File[][]>([]);
  const library = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const t = useTranslations();
  const uploading = pending.length > 0;

  useLayoutEffect(() => {
    onUploadingChange(uploading);
  }, [onUploadingChange, uploading]);

  useLayoutEffect(() => () => onUploadingChange(false), [onUploadingChange]);

  const upload = async (files: File[]) => {
    if (disabled || !files.length) return;
    if (maxPhotos && photos.length + pending.flat().length + files.length > maxPhotos) {
      onError(t("photos.limit", { n: maxPhotos }));
      return;
    }
    setFailed((batches) => batches.filter((batch) => batch !== files));
    setPending((batches) => [...batches, files]);
    try {
      const result = await uploadPhotos(files);
      if (!result.ok || result.photos.length !== files.length) {
        setFailed((batches) => [...batches, files]);
        return;
      }
      if (!library.current) return;
      onPhotosChange((current) => {
        const unique = new Map(current.map((photo) => [photo.sha256, photo]));
        for (const photo of result.photos) unique.set(photo.sha256, photo);
        return [...unique.values()];
      });
    } catch {
      setFailed((batches) => [...batches, files]);
    } finally {
      setPending((batches) => batches.filter((batch) => batch !== files));
    }
  };

  const pick = (event: React.ChangeEvent<HTMLInputElement>) => {
    void upload(Array.from(event.target.files ?? []));
    event.target.value = "";
  };

  return (
    <div
      className="min-w-0 space-y-3 [overflow-wrap:anywhere]"
      onPaste={(event) => {
        const images = Array.from(event.clipboardData.files).filter((file) => file.type.startsWith("image/"));
        if (images.length) {
          event.preventDefault();
          void upload(images);
        }
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragging(!disabled);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        setDragging(false);
        void upload(Array.from(event.dataTransfer.files));
      }}
    >
      {children}
      <div className="flex flex-wrap items-center gap-3">
        {photos.map((photo, index) => {
          const movePhoto = (delta: -1 | 1) => {
            onPhotosChange((current) => {
              const target = index + delta;
              if (target < 0 || target >= current.length) return current;
              const next = [...current];
              const [item] = next.splice(index, 1);
              if (!item) return current;
              next.splice(target, 0, item);
              return next;
            });
          };
          return (
            <div key={photo.sha256} className="relative flex flex-col items-center gap-1">
              <img src={getPhotoUrl(photo.thumb_path)} alt={t("photos.preview", { n: index + 1 })}
                className="size-16 rounded object-cover border border-base-300" />
              <button
                type="button"
                disabled={disabled}
                onClick={() => onPhotosChange((current) => current.filter((item) => item.sha256 !== photo.sha256))}
                className="btn btn-xs btn-circle absolute -top-1.5 -right-1.5"
                aria-label={t("photos.remove", { n: index + 1 })}
              >
                <X className="size-3" />
              </button>
              {photos.length > 1 && (
                <div className="flex gap-1">
                  <button
                    type="button"
                    disabled={disabled || index === 0}
                    onClick={() => movePhoto(-1)}
                    className="btn btn-xs btn-ghost px-1"
                    aria-label={t("photos.move_left", { n: index + 1 })}
                  >
                    <ArrowLeft className="size-3" />
                  </button>
                  <button
                    type="button"
                    disabled={disabled || index === photos.length - 1}
                    onClick={() => movePhoto(1)}
                    className="btn btn-xs btn-ghost px-1"
                    aria-label={t("photos.move_right", { n: index + 1 })}
                  >
                    <ArrowRight className="size-3" />
                  </button>
                </div>
              )}
            </div>
          );
        })}
        <input ref={library} type="file" accept="image/*" multiple hidden disabled={disabled} onChange={pick} />
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden disabled={disabled} onChange={pick} />
        <button
          type="button"
          disabled={disabled}
          onClick={() => camera.current?.click()}
          className="btn btn-outline flex-1 sm:hidden"
        >
          <Camera className="size-5" />
          {t("photos.camera")}
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => library.current?.click()}
          className={`btn btn-outline flex-1 sm:h-auto sm:flex-col sm:border-dashed sm:py-4 ${
            dragging ? "border-primary bg-secondary" : "border-base-300"
          }`}
        >
          <ImagePlus className="size-5" />
          <span className="sm:hidden">{t("photos.library")}</span>
          <span className="hidden sm:inline">{t("photos.drop_hint")}</span>
          <span className="hidden text-xs font-normal opacity-70 sm:inline">{t("photos.drop_subhint")}</span>
        </button>
      </div>
      {uploading && (
        <p role="status" className="flex items-center gap-2 text-sm">
          <span className="loading loading-spinner loading-sm" />
          {t("photos.uploading", { n: pending.flat().length })}
        </p>
      )}
      {failed.map((files, index) => (
        <div key={index} className="flex flex-wrap items-center gap-2 text-sm">
          <span role="alert" className="min-w-0 text-error">
            {t("photos.upload_failed")}: {files.map((file) => file.name).join(t("common.list_separator"))}
          </span>
          <button type="button" disabled={disabled} className="btn btn-sm" onClick={() => void upload(files)}>
            {t("photos.retry")}
          </button>
          <button type="button" disabled={disabled} className="btn btn-sm btn-ghost"
            onClick={() => setFailed((batches) => batches.filter((batch) => batch !== files))}>
            {t("common.cancel")}
          </button>
        </div>
      ))}
    </div>
  );
}