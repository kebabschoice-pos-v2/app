package com.kebabschoice.pos;

import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

/**
 * Native PNG share untuk WebView Capacitor (.apk).
 *
 * Kenapa plugin ini ada: di dalam Android WebView, `navigator.share({ files })`
 * dan `<a download>` blob sering GAGAL atau tidak memunculkan WhatsApp sama
 * sekali (WebView tidak punya implementasi Web Share Level 2 yang lengkap).
 * Jalur yang benar adalah ACTION_SEND + FileProvider.
 *
 * Alur: base64 PNG -> tulis ke cacheDir/share -> FileProvider content:// ->
 * Intent.ACTION_SEND (type image/png) -> WhatsApp / WhatsApp Business / chooser.
 *
 * JS: ImageShare.sharePng({ base64, fileName?, target?: "chooser"|"whatsapp"|"whatsapp_business", title? })
 *   -> { shared: true, package?, fallback? }
 */
@CapacitorPlugin(name = "ImageShare")
public class ImageSharePlugin extends Plugin {

    private static final String WA_REGULAR = "com.whatsapp";
    private static final String WA_BUSINESS = "com.whatsapp.w4b";
    /** Cache gambar share dibatasi umur & jumlah agar tidak menumpuk di tablet. */
    private static final long SHARE_CACHE_MAX_AGE_MS = 60L * 60L * 1000L;
    private static final int SHARE_CACHE_MAX_FILES = 30;

    @PluginMethod
    public void sharePng(PluginCall call) {
        String base64 = call.getString("base64");
        if (base64 == null || base64.isEmpty()) {
            call.reject("base64 PNG wajib diisi");
            return;
        }
        String fileName = call.getString("fileName", "share.png");
        String target = call.getString("target", "chooser");
        String title = call.getString("title", "KebabsChoice");

        String payload = base64.trim();
        int comma = payload.indexOf(',');
        if (payload.startsWith("data:") && comma >= 0) {
            payload = payload.substring(comma + 1);
        }

        byte[] bytes;
        try {
            bytes = Base64.decode(payload, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            call.reject("base64 tidak valid");
            return;
        }
        if (bytes == null || bytes.length == 0) {
            call.reject("PNG kosong");
            return;
        }

        File dir = new File(getContext().getCacheDir(), "share");
        if (!dir.exists() && !dir.mkdirs()) {
            call.reject("Gagal membuat folder cache share");
            return;
        }

        String safeName = fileName == null ? "share.png" : fileName;
        safeName = safeName.replaceAll("[^a-zA-Z0-9._-]", "_");
        if (!safeName.toLowerCase().endsWith(".png")) {
            safeName = safeName + ".png";
        }
        File outFile = new File(dir, safeName);

        try (FileOutputStream fos = new FileOutputStream(outFile, false)) {
            fos.write(bytes);
            fos.flush();
        } catch (IOException e) {
            call.reject("Gagal menulis PNG: " + e.getMessage());
            return;
        }

        trimShareCache(dir);

        Uri uri;
        try {
            uri = FileProvider.getUriForFile(
                getContext(),
                getContext().getPackageName() + ".fileprovider",
                outFile
            );
        } catch (IllegalArgumentException e) {
            // Path cache tidak tercakup file_paths.xml -> ACTION_SEND pasti gagal.
            call.reject("FileProvider tidak mencakup folder share: " + e.getMessage());
            return;
        }

        Intent send = buildSendIntent(uri, title);

        String pkg = null;
        java.util.List<String> waTargets = resolveWhatsAppPackages(target);
        if (!waTargets.isEmpty()) {
            Intent probe = buildSendIntent(uri, title);
            for (String candidate : waTargets) {
                // WhatsApp / WhatsApp Business mungkin tidak terpasang di tablet ini.
                probe.setPackage(candidate);
                if (probe.resolveActivity(getContext().getPackageManager()) != null) {
                    pkg = candidate;
                    break;
                }
            }
            if (pkg != null) {
                send.setPackage(pkg);
            }
        }

        int granted = startShare(pkg != null ? send : chooserFor(send, title));
        if (granted == SHARE_OK) {
            JSObject ret = new JSObject();
            ret.put("shared", true);
            if (pkg != null) ret.put("package", pkg);
            call.resolve(ret);
            return;
        }

        // Target langsung gagal (mis. WhatsApp di-force-stop / tanpa activity
        // SEND) -> jatuh ke chooser Android, bukan gagal total.
        if (pkg != null) {
            int fallback = startShare(chooserFor(send, title));
            if (fallback == SHARE_OK) {
                JSObject ret = new JSObject();
                ret.put("shared", true);
                ret.put("fallback", "chooser");
                call.resolve(ret);
                return;
            }
        }

        call.reject("Tidak ada aplikasi untuk membagikan gambar");
    }

    private static final int SHARE_OK = 0;
    private static final int SHARE_NO_APP = 1;
    private static final int SHARE_ERROR = 2;

    /** Intent dasar untuk satu file PNG lewat FileProvider. */
    private static Intent buildSendIntent(Uri uri, String title) {
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType("image/png");
        send.putExtra(Intent.EXTRA_STREAM, uri);
        send.putExtra(Intent.EXTRA_TITLE, title);
        send.putExtra(Intent.EXTRA_SUBJECT, title);
        // Sebagian target (WhatsApp) memakai EXTRA_TEXT sebagai caption kosong;
        // jangan kirim teks agar struk tidak berubah menjadi pesan teks.
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        // ClipData membuat izin baca ikut terbawa ke chooser di Android 11+.
        ClipData clip = ClipData.newRawUri("image/png", uri);
        send.setClipData(clip);
        return send;
    }

    private static Intent chooserFor(Intent send, String title) {
        Intent chooser = Intent.createChooser(send, title);
        chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        return chooser;
    }

    /**
     * startActivity HARUS di UI thread; Capacitor menjalankan @PluginMethod di
     * thread "CapacitorPlugins". Chooser sendiri butuh activity yang hidup.
     */
    private int startShare(final Intent intent) {
        final int[] result = {SHARE_ERROR};
        final Object lock = new Object();
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getActivity().runOnUiThread(() -> {
            try {
                getActivity().startActivity(intent);
                result[0] = SHARE_OK;
            } catch (ActivityNotFoundException e) {
                result[0] = SHARE_NO_APP;
            } catch (Exception e) {
                result[0] = SHARE_ERROR;
            } finally {
                synchronized (lock) {
                    lock.notifyAll();
                }
            }
        });
        synchronized (lock) {
            try {
                lock.wait(3000L);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
        return result[0];
    }

    /**
     * Kandidat paket WhatsApp sesuai target yang diminta. "auto" hanya dipakai
     * saat pemanggil tidak menentukan target; urutan mengikuti target.
     */
    private static java.util.List<String> resolveWhatsAppPackages(String target) {
        java.util.List<String> out = new java.util.ArrayList<>();
        if (target == null) return out;
        switch (target) {
            case "whatsapp":
                out.add(WA_REGULAR);
                out.add(WA_BUSINESS);
                break;
            case "whatsapp_business":
                out.add(WA_BUSINESS);
                out.add(WA_REGULAR);
                break;
            default:
                // "chooser": jangan kunci ke WhatsApp.
                break;
        }
        return out;
    }

    /** Hapus file share lama; tablet kasir dipakai berbulan-bulan tanpa clear cache. */
    private static void trimShareCache(File dir) {
        try {
            File[] files = dir.listFiles();
            if (files == null || files.length == 0) return;

            long cutoff = System.currentTimeMillis() - SHARE_CACHE_MAX_AGE_MS;
            for (File f : files) {
                if (f.isFile() && f.lastModified() < cutoff) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }

            files = dir.listFiles();
            if (files == null || files.length <= SHARE_CACHE_MAX_FILES) return;

            java.util.Arrays.sort(files, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
            int excess = files.length - SHARE_CACHE_MAX_FILES;
            for (int i = 0; i < excess; i++) {
                if (files[i].isFile()) {
                    //noinspection ResultOfMethodCallIgnored
                    files[i].delete();
                }
            }
        } catch (Exception ignored) {
            // Pembersihan cache tidak boleh menggagalkan share.
        }
    }
}
