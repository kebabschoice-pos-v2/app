package com.kebabschoice.pos;

import android.view.WindowManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * ScreenBrightness — menaikkan backlight layar tablet ke 100% saat absensi wajah.
 *
 * JS: ScreenBrightness.setBrightness({ level: 1.0 })   // level 0.0f - 1.0f
 *     ScreenBrightness.resetBrightness()               // kembali ke kecerahan sistem
 *
 * Catatan: memakai WindowManager.LayoutParams.screenBrightness sehingga TIDAK
 * membutuhkan izin WRITE_SETTINGS dan bekerja di semua versi Android. Override
 * ini hanya berlaku selama window aplikasi aktif, jadi layar otomatis kembali
 * normal ketika aplikasi ditutup.
 */
@CapacitorPlugin(name = "ScreenBrightness")
public class ScreenBrightnessPlugin extends Plugin {

    @PluginMethod
    public void setBrightness(PluginCall call) {
        Float raw = call.getFloat("level");
        final float level = raw == null ? 1.0f : Math.max(0.0f, Math.min(1.0f, raw));
        if (getActivity() == null) {
            call.reject("Activity tidak tersedia");
            return;
        }
        getActivity().runOnUiThread(() -> {
            try {
                WindowManager.LayoutParams lp = getActivity().getWindow().getAttributes();
                lp.screenBrightness = level;
                getActivity().getWindow().setAttributes(lp);
                JSObject ret = new JSObject();
                ret.put("level", level);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Gagal mengubah kecerahan layar: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void resetBrightness(PluginCall call) {
        if (getActivity() == null) {
            call.reject("Activity tidak tersedia");
            return;
        }
        getActivity().runOnUiThread(() -> {
            try {
                WindowManager.LayoutParams lp = getActivity().getWindow().getAttributes();
                lp.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
                getActivity().getWindow().setAttributes(lp);
                JSObject ret = new JSObject();
                ret.put("level", -1.0);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Gagal mengembalikan kecerahan layar: " + e.getMessage());
            }
        });
    }
}
