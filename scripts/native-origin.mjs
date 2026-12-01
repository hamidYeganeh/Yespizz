import { publicHttpsOrigin } from "./public-https-origin.mjs";

if (process.env.NEXT_PUBLIC_YESPIZ_OFFLINE === "1" || process.env.YESPIZZ_ANDROID_DEMO === "1" ||
    process.env.YESPIZZ_LOCAL_DEMO === "1" ||
    process.env.YESPIZZ_VERIFY_BUILT === "1" || process.env.YESPIZZ_MOBILE_DEMO_ORIGIN) {
  throw new Error("Disable offline and demo modes for a connected native package.");
}

let origin;
try {
  origin = publicHttpsOrigin(process.env.CAPACITOR_SERVER_URL, {
    allowBuildFixture: process.env.YESPIZZ_NATIVE_BUILD_CHECK === "1",
  });
} catch {
  throw new Error("Set CAPACITOR_SERVER_URL to the public staging or release HTTPS origin.");
}

export const connectedOrigin = origin;
