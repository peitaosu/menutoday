import { client } from "./generated/client.gen";

export * from "./generated/index";
export * from "./generated/@tanstack/react-query.gen";
export { client };

let configuredBaseUrl = "";

export function configureApiClient(baseUrl: string): void {
  configuredBaseUrl = baseUrl.replace(/\/$/, "");
  client.setConfig({
    baseUrl: configuredBaseUrl,
    credentials: "include"
  });
}

export async function authRequest<T>(
  path: string,
  options?: { method?: string; body?: unknown }
): Promise<{ ok: boolean; status: number; data: T | null }> {
  const url = `${configuredBaseUrl}/api/auth${path}`;
  const res = await fetch(url, {
    method: options?.method ?? "GET",
    credentials: "include",
    headers: options?.body ? { "Content-Type": "application/json" } : undefined,
    body: options?.body ? JSON.stringify(options.body) : undefined
  });
  let data: T | null = null;
  try {
    data = (await res.json()) as T;
  } catch {
    data = null;
  }
  return { ok: res.ok, status: res.status, data };
}

export function getPhotoUrl(relativePath: string): string {
  const clean = relativePath.replace(/^\/+/, "");
  return `${configuredBaseUrl}/api/photos/${clean}`;
}

export interface UploadedPhotoDescriptor {
  webp_path: string;
  thumb_path: string;
  width: number;
  height: number;
  sha256: string;
  sort?: number;
}

export async function uploadPhotos(
  files: File[]
): Promise<{ ok: boolean; status: number; photos: UploadedPhotoDescriptor[]; error?: string }> {
  const form = new FormData();
  for (const file of files) {
    form.append("files", file);
  }
  const res = await fetch(`${configuredBaseUrl}/api/photos`, {
    method: "POST",
    credentials: "include",
    body: form
  });
  if (!res.ok) {
    let message = "上传失败";
    try {
      const err = (await res.json()) as { message?: string };
      if (err.message) message = err.message;
    } catch {
      message = "上传失败";
    }
    return { ok: false, status: res.status, photos: [], error: message };
  }
  const data = (await res.json()) as { photos: UploadedPhotoDescriptor[] };
  return { ok: true, status: res.status, photos: data.photos ?? [] };
}

export async function downloadBackupArchive(
  format: "tar.zst" | "zip" = "tar.zst"
): Promise<{ ok: boolean; status: number; blob?: Blob; filename?: string; error?: string }> {
  const res = await fetch(
    `${configuredBaseUrl}/api/backup/export?format=${encodeURIComponent(format)}`,
    {
      method: "POST",
      credentials: "include"
    }
  );
  if (!res.ok) {
    let message = "导出失败";
    try {
      const err = (await res.json()) as { message?: string };
      if (err.message) message = err.message;
    } catch {
      message = "导出失败";
    }
    return { ok: false, status: res.status, error: message };
  }
  const disp = res.headers.get("Content-Disposition") ?? "";
  const match = disp.match(/filename="([^"]+)"/);
  const filename = match?.[1] ?? `menutoday-backup.${format}`;
  const blob = await res.blob();
  return { ok: true, status: res.status, blob, filename };
}

export async function uploadBackupRestore(
  file: File
): Promise<{
  ok: boolean;
  status: number;
  data?: { restored_tables: Record<string, number>; restored_photos: number };
  error?: string;
}> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`${configuredBaseUrl}/api/backup/restore`, {
    method: "POST",
    credentials: "include",
    body: form
  });
  if (!res.ok) {
    let message = "恢复失败";
    try {
      const err = (await res.json()) as { message?: string };
      if (err.message) message = err.message;
    } catch {
      message = "恢复失败";
    }
    return { ok: false, status: res.status, error: message };
  }
  const data = (await res.json()) as {
    restored_tables: Record<string, number>;
    restored_photos: number;
  };
  return { ok: true, status: res.status, data };
}

export async function fetchPublicShareSsr<T>(
  token: string,
  internalApiBaseUrl: string
): Promise<{ status: number; data: T | null }> {
  const base = internalApiBaseUrl.replace(/\/$/, "");
  const res = await fetch(
    `${base}/api/shares/${encodeURIComponent(token)}`,
    { cache: "no-store" }
  );
  if (!res.ok) {
    return { status: res.status, data: null };
  }
  const data = (await res.json()) as T;
  return { status: res.status, data };
}
