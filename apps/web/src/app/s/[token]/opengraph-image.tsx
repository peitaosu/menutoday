import { ImageResponse } from "next/og";
import { fetchPublicShareSsr } from "@menu-today/api-client";
import type { PublicShareResponse } from "@menu-today/domain/schemas";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const INTERNAL_API = process.env.INTERNAL_API_URL ?? "http://127.0.0.1:3001";

export default async function ShareOgImage({
  params
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const { data } = await fetchPublicShareSsr<PublicShareResponse>(
    token,
    INTERNAL_API
  ).catch(() => ({ status: 500, data: null }));

  const dateLabel = data?.snapshot.date ?? "Today";
  const dishes = data
    ? [
        ...data.snapshot.slots.breakfast,
        ...data.snapshot.slots.lunch,
        ...data.snapshot.slots.dinner
      ]
        .slice(0, 6)
        .map((d) => d.name)
    : ["menutoday"];

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          background: "#faf8f5",
          color: "#32231d",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px",
          border: "12px solid #ece5de"
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div style={{ fontSize: 22, letterSpacing: "0.14em", color: "#e94b2c" }}>
            MENU_TODAY · DAILY MENU
          </div>
          <div style={{ fontSize: 64, fontWeight: 700 }}>{dateLabel}</div>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "16px" }}>
          {dishes.map((name) => (
            <div
              key={name}
              style={{
                background: "#ffffff",
                border: "2px solid #ece5de",
                borderRadius: "16px",
                padding: "14px 24px",
                fontSize: 28
              }}
            >
              {name}
            </div>
          ))}
        </div>
      </div>
    ),
    size
  );
}
