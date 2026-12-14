import { ImageResponse } from "next/og";

import { sprigIconSvg } from "@/components/brand/sprig";

/**
 * F-025 CA-7 (plan D-6): the image shared for any page without its own (products use their main
 * photo). The sprig in linen on olive, 1200×630.
 */
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "Sijôu";

const svg = sprigIconSvg({ fg: "#FBFAF8", bg: "#4A552F", radius: 0 });

export default function OpenGraphImage() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "#4A552F",
      }}
    >
      <img
        alt=""
        width={480}
        height={480}
        src={`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`}
      />
    </div>,
    size,
  );
}
