import { registerPlugin } from "@capacitor/core";
import { isCapacitorAndroid } from "./native-whatsapp.ts";

export type NativeImageShareTarget = "chooser" | "whatsapp" | "whatsapp_business";

export interface NativeSharePngOptions {
  base64: string;
  fileName?: string;
  title?: string;
  target?: NativeImageShareTarget;
}

export interface NativeSharePngResult {
  shared: boolean;
  package?: string;
  fallback?: string;
}

interface ImageSharePlugin {
  sharePng(options: NativeSharePngOptions): Promise<NativeSharePngResult>;
}

type CapacitorWindow = {
  Capacitor?: {
    Plugins?: { ImageShare?: ImageSharePlugin };
  };
};

const ImageShare = registerPlugin<ImageSharePlugin>("ImageShare");

export { isCapacitorAndroid };

export async function sharePngNativeAndroid(
  options: NativeSharePngOptions,
): Promise<NativeSharePngResult> {
  const direct =
    typeof window !== "undefined"
      ? (window as unknown as CapacitorWindow).Capacitor?.Plugins?.ImageShare
      : undefined;
  const plugin = direct ?? ImageShare;
  return plugin.sharePng(options);
}

export async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}
