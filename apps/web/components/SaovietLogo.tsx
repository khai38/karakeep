import Image from "next/image";

import { BRAND_NAME } from "@karakeep/shared/brand";

export default function SaovietLogo({ height }: { height: number }) {
  const width = Math.round((height * 256) / 118);
  return (
    <span className="flex items-center">
      <Image
        src="/icons/saoviet-logo-light.png"
        alt={BRAND_NAME}
        width={width}
        height={height}
        style={{ height, width: "auto" }}
        className="block dark:hidden"
      />
      <Image
        src="/icons/saoviet-logo-dark.png"
        alt={BRAND_NAME}
        width={width}
        height={height}
        style={{ height, width: "auto" }}
        className="hidden dark:block"
      />
    </span>
  );
}
