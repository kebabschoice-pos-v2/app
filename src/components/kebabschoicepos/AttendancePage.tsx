import { useEffect, useRef, useState, useMemo } from "react";
import { toast } from "sonner";
import {
  Camera,
  Clock,
  Calendar,
  LogOut,
  UserCheck,
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
  Store,
  Laptop,
  Smartphone,
  Eye,
  X,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { resolveAuthenticatedUser } from "@/integrations/supabase/auth-guard";
import {
  recordAttendance,
  getAttendanceList,
  getStaffShifts,
  getHRStaffProfiles,
  updateHRStaffProfile,
  getRosterSchedule,
  getTodayOutletRoster,
  fetchAttendanceFaceSnapshot,
  formatLocalDateWIB,
  type StaffAttendance,
  type StaffShift,
  type StaffProfile,
  type MonthlyRosterSchedule,
} from "@/services/hr.service";
import { resolveActiveStaffOutlet } from "@/services/outlet.service";
import { getStaffList, isOutletDeviceAccount, isOwnerAccount, type StaffItem } from "@/services/staff.service";
import {
  captureVideoFrameToDetectionCanvas,
  computeAverageLuminance,
  ensureFaceModelsLoaded,
  extractFaceDescriptorFromElement,
  computeFaceCentroid,
  FACE_ENROLL_MIN_DETECTION_SCORE,
  FACE_ENROLL_SAMPLE_COUNT,
  FACE_FAST_DETECT_INPUT_SIZE,
  FACE_LUMA_DARK_THRESHOLD,
  FACE_MATCH_THRESHOLD,
  FACE_VERIFY_FRAME_GAP_MS,
  FACE_VERIFY_MAX_FRAMES,
  FACE_VERIFY_MIN_DETECTION_SCORE,
  FACE_VERIFY_TIMEOUT_MESSAGE,
  FACE_VERIFY_TIMEOUT_MS,
  getCachedFaceDescriptor,
  getSharedDetectionCanvas,
  isDarkLuminance,
  isFaceVerifyTimeoutError,
  isValidFaceDescriptor,
  isVideoFrameReady,
  parseFaceDescriptor,
  resolveRingLightActive,
  saveCachedFaceDescriptor,
  verifyFaceBestOfFrames,
  withFaceVerifyTimeout,
} from "@/lib/face-biometrics";
import { boostScreenBrightness, resetScreenBrightness } from "@/lib/screen-brightness";
import {
  loadFaceDescriptorsFromServer,
  persistFaceDescriptor,
  syncFaceCacheFromServer,
} from "@/services/face-descriptor.service";
import { resolveCurrentBusinessIds } from "@/services/outlet.service";
import { playSound } from "@/lib/pos-sound-engine";
import { SuccessCheckAnimation } from "@/components/ui/SuccessCheckAnimation";
import { useTranslation } from "@/lib/i18n";

interface AttendancePageProps {
  initialTab?: "in" | "out" | "history" | "shifts";
  snapshot?: any;
  profile?: any;
  onRefresh?: () => Promise<void> | void;
}

export function AttendancePage({
  initialTab = "in",
  snapshot,
  profile,
  onRefresh,
}: AttendancePageProps) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<"in" | "out" | "history" | "shifts">(initialTab);
  const [staffList, setStaffList] = useState<StaffProfile[]>([]);
  const [shifts, setShifts] = useState<StaffShift[]>([]);
  const [attendances, setAttendances] = useState<StaffAttendance[]>([]);
  const [rosterSchedule, setRosterSchedule] = useState<MonthlyRosterSchedule | null>(null);
  const [todayRoster, setTodayRoster] = useState<{
    morningStaff: string[];
    nightStaff: string[];
    offOrLeaveStaff: { name: string; status: "OFF" | "SAKIT" | "IZIN"; note?: string }[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const ownerNamesRef = useRef<Set<string>>(new Set(["iky", "owner", "owner hq"]));
  const [resolvedOutletState, setResolvedOutletState] = useState<{ id: string; name: string } | null>(() => {
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem("kebabschoicepos_active_outlet");
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.id && parsed.id !== "all" && parsed.id !== "default") {
            return { id: parsed.id, name: parsed.name || "Cabang Aktif" };
          }
        }
        const savedId =
          localStorage.getItem("kebabschoicepos_selected_outlet_id") ||
          localStorage.getItem("kebabschoicepos_active_outlet_id");
        if (savedId && savedId !== "all" && savedId !== "default") {
          const matched = (snapshot?.outlets as any[])?.find((o: any) => o.id === savedId);
          return { id: savedId, name: matched?.name || "Cabang Aktif" };
        }
      } catch {}
    }
    return null;
  });

  useEffect(() => {
    const syncActiveOutlet = () => {
      resolveActiveStaffOutlet()
        .then((res) => {
          if (res && res.outletId && res.outletId !== "default") {
            setResolvedOutletState({ id: res.outletId, name: res.outletName });
          }
        })
        .catch(() => undefined);
    };
    syncActiveOutlet();

    const handleOutletChanged = (e: any) => {
      if (e?.detail?.outletId) {
        const nextId = e.detail.outletId;
        const nextName =
          e.detail.outletName ||
          (snapshot?.outlets as any[])?.find((o: any) => o.id === nextId)?.name ||
          "Cabang Aktif";
        setResolvedOutletState({ id: nextId, name: nextName });
      } else {
        syncActiveOutlet();
      }
    };
    window.addEventListener("outlet:changed", handleOutletChanged);
    return () => window.removeEventListener("outlet:changed", handleOutletChanged);
  }, [snapshot?.assignedOutletId, snapshot?.outlets]);

  // Active Outlet: Prioritize resolved staff/owner outlet, then snapshot assigned outlet
  const activeOutlet =
    resolvedOutletState ||
    (snapshot?.assignedOutletId
      ? (snapshot?.outlets as any[])?.find((o: any) => o.id === snapshot.assignedOutletId)
      : null) ||
    snapshot?.outlets?.[0] || {
      id: "out-main",
      name: "Outlet Utama",
    };

  // Selected Employee for Attendance
  const [selectedStaffId, setSelectedStaffId] = useState<string>("");

  // Branch staff filtered for active outlet (strictly operational branch staff, excluding OWNER)
  const branchStaffProfiles = useMemo(() => {
    const nonOwners = staffList.filter(
      (s) => !isOwnerAccount(s) && s.full_name.trim().toLowerCase() !== "iky",
    );
    const filtered = nonOwners.filter(
      (s) => !s.outlet_id || s.outlet_id === activeOutlet.id || s.outlet_id === "all",
    );
    return filtered.length > 0 ? filtered : nonOwners;
  }, [staffList, activeOutlet.id]);

  // Always keep selectedStaffId synced to a valid operational member of branchStaffProfiles
  useEffect(() => {
    if (branchStaffProfiles.length === 0) return;
    const isStillValid = branchStaffProfiles.some((p) => p.user_id === selectedStaffId);
    if (!selectedStaffId || !isStillValid) {
      const activeCashier =
        typeof window !== "undefined"
          ? localStorage.getItem("kebabschoicepos_active_cashier_name")
          : null;
      const found =
        (activeCashier && activeCashier.trim().toLowerCase() !== "iky"
          ? branchStaffProfiles.find(
              (p) => p.full_name.trim().toLowerCase() === activeCashier.trim().toLowerCase(),
            )
          : null) ||
        branchStaffProfiles.find((p) => p.user_id === profile?.id && !isOwnerAccount(p)) ||
        branchStaffProfiles[0];
      if (found) setSelectedStaffId(found.user_id);
    }
  }, [branchStaffProfiles, selectedStaffId, profile?.id]);

  // Camera & Real Biometric Face Recognition State (Tanpa PIN Karyawan)
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [ringLightMode, setRingLightMode] = useState<"auto" | "on" | "off">("auto");
  const [ambientLuma, setAmbientLuma] = useState<number | null>(null);
  // Status lampu pada mode Auto, memakai histeresis (nyala < 115, mati > 135)
  // supaya tidak berkedip saat kamera menyesuaikan eksposur otomatis.
  const [autoRingLightActive, setAutoRingLightActive] = useState(false);
  // Ref cermin `autoRingLightActive` untuk interval luma (hindari closure basi).
  const autoRingLightRef = useRef(false);
  // Naik setiap siklus absensi selesai / ganti karyawan / kamera berhenti, agar
  // interval luma dan efek backlight dijalankan ulang dari kondisi bersih.
  const [ringLightCycle, setRingLightCycle] = useState(0);
  // Lock pemindaian berbasis ref (tidak tergantung render) + id sesi pindai.
  const scanLockRef = useRef(false);
  const scanSessionRef = useRef(0);
  const scanCancelledRef = useRef(false);
  const startCameraPromiseRef = useRef<Promise<boolean> | null>(null);
  const refreshInFlightRef = useRef(false);
  const [isEnrollingFace, setIsEnrollingFace] = useState(false);
  const [forceReEnrollMode, setForceReEnrollMode] = useState(false);
  const [faceModelsReady, setFaceModelsReady] = useState(false);
  const [faceRejectMessage, setFaceRejectMessage] = useState<string | null>(null);
  const [lastMatchDistance, setLastMatchDistance] = useState<number | null>(null);
  const [scanProgress, setScanProgress] = useState(0);
  const [, setCapturedSnapshot] = useState<string | null>(null);

  const canManageFaceReEnroll = useMemo(() => {
    const r = String(snapshot?.role || "").toLowerCase();
    return ["owner", "admin", "hq", "manager"].includes(r);
  }, [snapshot?.role]);

  useEffect(() => {
    setFaceRejectMessage(null);
    setLastMatchDistance(null);
    setForceReEnrollMode(false);
  }, [selectedStaffId, tab]);

  // Success Confirmation Modal
  const [successRecord, setSuccessRecord] = useState<StaffAttendance | null>(null);

  // Image preview modal in history
  const [previewImage, setPreviewImage] = useState<{ url: string; name: string } | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    ensureFaceModelsLoaded()
      .then((ok) => setFaceModelsReady(ok))
      .catch(() => setFaceModelsReady(false));
  }, []);

  const ringLightActive = useMemo(() => {
    if (ringLightMode === "on") return true;
    if (ringLightMode === "off") return false;
    // Mode Auto: pakai status histeresis, dan sekaligus jaga kompatibilitas
    // pemeriksaan ambang keras saat status histeresis belum sempat diperbarui.
    return autoRingLightActive || isDarkLuminance(ambientLuma ?? Number.NaN, FACE_LUMA_DARK_THRESHOLD);
  }, [ambientLuma, autoRingLightActive, ringLightMode]);

  const scanStatusLabel = useMemo(() => {
    if (isScanning || isEnrollingFace) return "Memverifikasi...";
    if (!isCameraActive) return "Menyiapkan kamera...";
    if (!faceModelsReady) return "Menyiapkan kamera...";
    return "Siap Pindai";
  }, [faceModelsReady, isCameraActive, isEnrollingFace, isScanning]);

  async function loadData() {
    try {
      setLoading(true);
      await resolveAuthenticatedUser().catch(() => null);
      const now = new Date();

      // Resolve active outlet dynamically from profile / session
      let targetOutletId = activeOutlet.id;
      let targetOutletName = activeOutlet.name;
      try {
        const resolved = await resolveActiveStaffOutlet(profile?.id);
        if (resolved && resolved.outletId) {
          targetOutletId = resolved.outletId;
          targetOutletName = resolved.outletName || targetOutletName;
          setResolvedOutletState({ id: resolved.outletId, name: targetOutletName });
        }
      } catch {}

      // Muat ulang seluruh descriptor dari Supabase pada business + outlet aktif.
      // Ini wajib dilakukan pada setiap open/reload halaman; cache localStorage
      // hanya fallback offline dan tidak lagi jadi sumber kebenaran.
      const { allIds: branchBusinessIds } = await resolveCurrentBusinessIds(
        snapshot?.businessId || undefined,
        targetOutletId,
      ).catch(() => ({ primaryId: snapshot?.businessId || "", allIds: [] as string[] }));
      const faceDescriptorRows = await loadFaceDescriptorsFromServer({
        businessIds: branchBusinessIds.length > 0 ? branchBusinessIds : [snapshot?.businessId || ""],
        outletId: targetOutletId,
      }).catch((error) => {
        console.warn("[AttendancePage] Descriptor Supabase tidak dapat dimuat; mencoba cache offline:", error);
        return [];
      });
      const faceDescriptorsByUser = new Map(
        faceDescriptorRows.map((row) => [row.userId, row.descriptor]),
      );
      syncFaceCacheFromServer(faceDescriptorRows, saveCachedFaceDescriptor);

      const [profiles, rawStaffList, shiftList, attList, roster, rawTodayRoster] = await Promise.all([
        getHRStaffProfiles(snapshot?.businessId).catch(() => [] as StaffProfile[]),
        getStaffList().catch(() => [] as StaffItem[]),
        getStaffShifts(targetOutletId).catch(() => [] as StaffShift[]),
        getAttendanceList({ outletId: targetOutletId }).catch(() => [] as StaffAttendance[]),
        getRosterSchedule(targetOutletId, now.getMonth() + 1, now.getFullYear()).catch(
          () => null,
        ),
        getTodayOutletRoster(targetOutletId, now).catch(() => null),
      ]);

      // Unify HR profiles + getStaffList() + snapshot.outlets roster (strictly operational branch staff, excluding OWNER)
      const nonOwnerInitial = profiles.filter(
        (p) => !isOwnerAccount(p) && p.full_name.trim().toLowerCase() !== "iky",
      );
      const mergedProfiles: StaffProfile[] = [...nonOwnerInitial];
      const seenKeys = new Set<string>(nonOwnerInitial.map((p) => p.user_id));
      const seenNames = new Set<string>(nonOwnerInitial.map((p) => p.full_name.trim().toLowerCase()));
      const outletListForCheck = (snapshot?.outlets as any[]) || [];

      for (const st of rawStaffList) {
        const key = st.user_id || st.id;
        const cleanName = String(st.name || "").trim();
        if (
          !key ||
          !cleanName ||
          cleanName.toLowerCase() === "iky" ||
          seenKeys.has(key) ||
          seenNames.has(cleanName.toLowerCase()) ||
          isOutletDeviceAccount(st, outletListForCheck) ||
          isOwnerAccount(st)
        ) {
          continue;
        }
        seenKeys.add(key);
        seenNames.add(cleanName.toLowerCase());
        const db = profiles.find((p) => p.user_id === key);
        const faceDescriptor =
          faceDescriptorsByUser.get(key) ||
          db?.face_descriptor ||
          getCachedFaceDescriptor(key, cleanName);
        mergedProfiles.push({
          id: `hr-prof-${key}`,
          user_id: key,
          outlet_id: st.outlet_id || null,
          outlet_name: st.outlet_name || st.outlet || targetOutletName,
          full_name: cleanName,
          phone: "-",
          address: "-",
          avatar_url: st.avatar_url || null,
          face_descriptor: faceDescriptor || null,
          job_title:
            st.role === "manager"
              ? "Store Manager"
              : st.role === "cashier"
                ? "Kasir POS"
                : "Staff Operasional",
          role: st.role || "cashier",
          employment_status: "Tetap",
          join_date: "2026-01-01",
        } as StaffProfile);
      }

      for (const out of outletListForCheck) {
        const s = (out?.settings && typeof out.settings === "object" ? out.settings : {}) as any;
        const rosterArr: any[] = Array.isArray(s.outlet_staff_roster) ? s.outlet_staff_roster : [];
        for (const emp of rosterArr) {
          const cleanName = String(emp.name || emp.full_name || "").trim();
          if (
            !cleanName ||
            cleanName.toLowerCase() === "iky" ||
            isOutletDeviceAccount(emp, outletListForCheck) ||
            isOwnerAccount(emp)
          ) {
            continue;
          }
          const key =
            emp.user_id ||
            emp.id ||
            `emp-${out.id}-${cleanName.toLowerCase().replace(/[^a-z0-9]/g, "_")}`;
          if (seenKeys.has(key) || seenNames.has(cleanName.toLowerCase())) continue;
          seenKeys.add(key);
          seenNames.add(cleanName.toLowerCase());
            const faceDescriptor =
              faceDescriptorsByUser.get(key) ||
              profiles.find((p) => p.user_id === key)?.face_descriptor ||
              (isValidFaceDescriptor(emp.face_descriptor) ? emp.face_descriptor : null) ||
              getCachedFaceDescriptor(key, cleanName);
            mergedProfiles.push({
              id: `hr-prof-${key}`,
              user_id: key,
              outlet_id: out.id || null,
              outlet_name: out.name || targetOutletName,
              full_name: cleanName,
              phone: emp.phone || "-",
              address: emp.address || "-",
              avatar_url: emp.avatar_url || null,
              face_descriptor: faceDescriptor || null,
              job_title: emp.job_title || "Kasir POS",
            role: (emp.role as any) || "cashier",
            employment_status: emp.employment_status || "Tetap",
            join_date: "2026-01-01",
          } as StaffProfile);
        }
      }

      setStaffList(mergedProfiles);
      setShifts(shiftList);
      setAttendances(attList);
      if (roster) setRosterSchedule(roster);
      if (rawTodayRoster) {
        const ownerNamesLower = new Set<string>(["iky", "owner", "owner hq"]);
        for (const p of profiles) {
          if (isOwnerAccount(p) && p.full_name) {
            ownerNamesLower.add(p.full_name.trim().toLowerCase());
          }
        }
        for (const st of rawStaffList) {
          if (isOwnerAccount(st) && st.name) {
            ownerNamesLower.add(st.name.trim().toLowerCase());
          }
        }
        ownerNamesRef.current = ownerNamesLower;
        const isAllowedRosterName = (nm?: string | null) => {
          const clean = String(nm || "").trim();
          if (!clean || clean === "-") return false;
          return !ownerNamesLower.has(clean.toLowerCase());
        };
        setTodayRoster({
          morningStaff: (rawTodayRoster.morningStaff || []).filter(isAllowedRosterName),
          nightStaff: (rawTodayRoster.nightStaff || []).filter(isAllowedRosterName),
          offOrLeaveStaff: (rawTodayRoster.offOrLeaveStaff || []).filter((o) =>
            isAllowedRosterName(o?.name),
          ),
        });
      }

      // Preselect active cashier from shift or first available operational branch staff member (never Owner)
      if (mergedProfiles.length > 0) {
        const activeCashier =
          typeof window !== "undefined"
            ? localStorage.getItem("kebabschoicepos_active_cashier_name")
            : null;
        const outletProfiles = mergedProfiles.filter(
          (p) => !p.outlet_id || p.outlet_id === targetOutletId || p.outlet_id === "all",
        );
        const candidateProfiles = outletProfiles.length > 0 ? outletProfiles : mergedProfiles;
        const currentIsValid = candidateProfiles.some((p) => p.user_id === selectedStaffId);
        if (!selectedStaffId || !currentIsValid) {
          const found =
            (activeCashier && activeCashier.trim().toLowerCase() !== "iky"
              ? candidateProfiles.find(
                  (p) => p.full_name.trim().toLowerCase() === activeCashier.trim().toLowerCase(),
                )
              : null) ||
            candidateProfiles.find((p) => p.user_id === profile?.id && !isOwnerAccount(p)) ||
            candidateProfiles[0];
          if (found) setSelectedStaffId(found.user_id);
        }
      }
    } catch (err) {
      console.error("[AttendancePage] Load error:", err);
    } finally {
      setLoading(false);
    }
  }

  const snapshotOutletsCount = Array.isArray(snapshot?.outlets) ? snapshot.outlets.length : 0;

  useEffect(() => {
    loadData();
    const handleShiftsUpdate = () => {
      getStaffShifts(activeOutlet.id).then(setShifts).catch(() => {});
      getTodayOutletRoster(activeOutlet.id)
        .then((r) => {
          if (!r) return;
          const filterNonOwner = (nm?: string | null) => {
            const c = String(nm || "").trim().toLowerCase();
            return (
              Boolean(c) &&
              c !== "-" &&
              !ownerNamesRef.current.has(c) &&
              !c.includes("owner hq")
            );
          };
          setTodayRoster({
            morningStaff: (r.morningStaff || []).filter(filterNonOwner),
            nightStaff: (r.nightStaff || []).filter(filterNonOwner),
            offOrLeaveStaff: (r.offOrLeaveStaff || []).filter((o) => filterNonOwner(o?.name)),
          });
        })
        .catch(() => {});
    };
    const handleSync = () => {
      loadData();
    };
    window.addEventListener("hr:shifts-updated", handleShiftsUpdate);
    window.addEventListener("hr:roster-updated", handleShiftsUpdate);
    window.addEventListener("app:snapshot-ready", handleSync);
    window.addEventListener("outlet:changed", handleSync);
    window.addEventListener("outlet:staff-updated", handleSync);
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "INITIAL_SESSION" || event === "SIGNED_IN") {
        loadData();
      }
    });
    return () => {
      window.removeEventListener("hr:shifts-updated", handleShiftsUpdate);
      window.removeEventListener("hr:roster-updated", handleShiftsUpdate);
      window.removeEventListener("app:snapshot-ready", handleSync);
      window.removeEventListener("outlet:changed", handleSync);
      window.removeEventListener("outlet:staff-updated", handleSync);
      subscription.unsubscribe();
    };
  }, [activeOutlet.id, snapshot?.businessId, snapshotOutletsCount]);

  // Camera Management
  function isStreamLive(video: HTMLVideoElement | null): boolean {
    const stream = video?.srcObject as MediaStream | null | undefined;
    if (!stream || typeof stream.getVideoTracks !== "function") return false;
    return stream.getVideoTracks().some((track) => track.readyState === "live");
  }

  function releaseVideoStream() {
    const video = videoRef.current;
    if (video && video.srcObject) {
      const stream = video.srcObject as MediaStream;
      stream.getTracks().forEach((track) => track.stop());
      video.srcObject = null;
    }
  }

  /**
   * Nyalakan kamera dengan bersih. Panggilan paralel memakai promise yang sama
   * (tidak membuka stream ganda), dan stream lama selalu dihentikan dulu.
   */
  function startCamera(): Promise<boolean> {
    if (startCameraPromiseRef.current) return startCameraPromiseRef.current;
    const run = (async () => {
      try {
        setCameraError(null);
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          setCameraError("Perangkat kamera tidak didukung pada browser ini.");
          return false;
        }
        releaseVideoStream();
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
        const video = videoRef.current;
        if (!video) {
          stream.getTracks().forEach((track) => track.stop());
          return false;
        }
        video.srcObject = stream;
        await video.play();
        setIsCameraActive(true);
        return true;
      } catch (err) {
        console.warn("[startCamera] Camera access error:", err);
        setCameraError("Kamera tidak dapat diakses atau izin kamera ditolak.");
        setIsCameraActive(false);
        return false;
      } finally {
        startCameraPromiseRef.current = null;
      }
    })();
    startCameraPromiseRef.current = run;
    return run;
  }

  /**
   * Pastikan video siap dideteksi (`readyState >= 2 && videoWidth > 0`).
   * Stream hangat langsung dipakai; bila kamera sempat mati, dinyalakan ulang
   * dengan bersih lalu ditunggu maksimal `waitMs`.
   */
  async function ensureVideoReady(waitMs = 2500): Promise<HTMLVideoElement | null> {
    const current = videoRef.current;
    if (isVideoFrameReady(current) && isStreamLive(current)) return current;
    if (!isStreamLive(current)) {
      const ok = await startCamera();
      if (!ok) return null;
    }
    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline) {
      const video = videoRef.current;
      if (isVideoFrameReady(video)) return video;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return isVideoFrameReady(videoRef.current) ? videoRef.current : null;
  }

  /**
   * Reset siklus Smart Ring-Light: `ringLightActive` (mode Auto) kembali ke
   * false BERSAMAAN dengan backlight normal. Siklus dinaikkan sehingga interval
   * luma langsung mengukur ulang dan efek backlight memanggil
   * `boostScreenBrightness()` lagi bila cahaya masih redup / mode "Nyala".
   */
  function resetRingLightCycle() {
    autoRingLightRef.current = false;
    setAutoRingLightActive(false);
    setAmbientLuma(null);
    void resetScreenBrightness();
    setRingLightCycle((c) => c + 1);
  }

  /** Lepas semua lock pemindaian dan batalkan sesi pindai yang sedang berjalan. */
  function resetScanLocks() {
    scanSessionRef.current += 1;
    scanCancelledRef.current = true;
    scanLockRef.current = false;
    setIsScanning(false);
    setScanProgress(0);
  }

  function stopCamera() {
    releaseVideoStream();
    setIsCameraActive(false);
    // Kamera ditutup -> ringLightActive false + backlight tablet kembali normal.
    resetRingLightCycle();
  }

  useEffect(() => {
    if (tab === "in" || tab === "out") {
      void startCamera();
      ensureFaceModelsLoaded()
        .then((ok) => setFaceModelsReady(ok))
        .catch(() => setFaceModelsReady(false));
    } else {
      stopCamera();
    }
    return () => {
      stopCamera();
    };
  }, [tab]);

  // Ganti karyawan: bersihkan lock pindai & siklus ring-light agar karyawan
  // berikutnya mulai dari kondisi bersih (lampu diukur ulang, backlight di-boost ulang).
  const prevStaffIdRef = useRef(selectedStaffId);
  useEffect(() => {
    if (prevStaffIdRef.current === selectedStaffId) return;
    prevStaffIdRef.current = selectedStaffId;
    resetScanLocks();
    resetRingLightCycle();
  }, [selectedStaffId]);

  // Pengukuran luma tiap 600ms. Dijalankan ulang setiap kali stream video aktif
  // kembali atau siklus ring-light di-reset (selesai absen / ganti karyawan).
  useEffect(() => {
    if (!isCameraActive) return;
    const measure = () => {
      const video = videoRef.current;
      if (!isVideoFrameReady(video)) return;
      const luma = computeAverageLuminance(video);
      setAmbientLuma(luma);
      const next = resolveRingLightActive(luma, autoRingLightRef.current);
      if (next !== autoRingLightRef.current) {
        autoRingLightRef.current = next;
        setAutoRingLightActive(next);
      }
    };
    measure();
    const timer = window.setInterval(measure, 600);
    return () => window.clearInterval(timer);
  }, [isCameraActive, ringLightCycle]);

  // ---------------------------------------------------------------------
  // Hardware: naikkan backlight tablet ke 100% selama Smart Ring-Light aktif,
  // dan WAJIB kembalikan ke normal saat lampu mati, absensi selesai, kamera
  // ditutup, atau halaman Absensi ditinggalkan (hemat baterai & mata kasir).
  // Dependency sengaja mencakup kamera, mode, karyawan & siklus supaya untuk
  // karyawan ke-2, ke-3, dst. `boostScreenBrightness()` PASTI dipanggil ulang.
  // ---------------------------------------------------------------------
  useEffect(() => {
    if (isCameraActive && ringLightActive) {
      void boostScreenBrightness();
    } else {
      void resetScreenBrightness();
    }
  }, [isCameraActive, ringLightActive, ringLightMode, selectedStaffId, ringLightCycle]);

  useEffect(() => {
    return () => {
      scanCancelledRef.current = true;
      scanLockRef.current = false;
      void resetScreenBrightness();
    };
  }, []);

  /** Tangkap frame ke 1 canvas offscreen reusable (maks 320px) untuk descriptor 128D. */
  function captureDetectionCanvasFrame(): { canvas: HTMLCanvasElement } | null {
    const video = videoRef.current;
    const target = getSharedDetectionCanvas();
    if (!isVideoFrameReady(video) || !target) return null;
    const captured = captureVideoFrameToDetectionCanvas(video, target, {
      luma: ambientLuma ?? undefined,
    });
    if (!captured) return null;
    return { canvas: captured.canvas };
  }

  // Capture live frame into hidden canvas and return JPEG dataURL
  function captureLiveCanvasFrame(): { canvas: HTMLCanvasElement; dataUrl: string } | null {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!isVideoFrameReady(video) || !canvas) {
      return null;
    }

    // Ringankan resolusi foto selfie (lebar maksimal 320px) agar hemat kuota storage Supabase (~15-25 KB)
    const rawW = video.videoWidth || 640;
    const rawH = video.videoHeight || 480;
    const maxW = 320;
    const scale = Math.min(1, maxW / rawW);
    const w = Math.round(rawW * scale);
    const h = Math.round(rawH * scale);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;

    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return {
      canvas,
      dataUrl: canvas.toDataURL("image/jpeg", 0.45),
    };
  }

  const selectedStaffProfile = useMemo(
    () => staffList.find((s) => s.user_id === selectedStaffId) || null,
    [staffList, selectedStaffId],
  );

  // Jam operasional Shift Pagi & Shift Malam dari master shift / roster cabang
  const shiftHoursMeta = useMemo(() => {
    const fmtRange = (start?: string, end?: string, fallback = "") => {
      const s = String(start || "").slice(0, 5);
      const e = String(end || "").slice(0, 5);
      return s && e ? `${s}–${e}` : fallback;
    };
    const morningShift = shifts.find((sh) => /pagi|morning|shift\s*1/i.test(String(sh.shift_name || "")));
    const nightShift = shifts.find((sh) => /malam|sore|siang|night|shift\s*2/i.test(String(sh.shift_name || "")));
    return {
      morningHours: fmtRange(morningShift?.start_time, morningShift?.end_time, "07:00–16:00"),
      nightHours: fmtRange(nightShift?.start_time, nightShift?.end_time, "13:00–22:00"),
    };
  }, [shifts]);

  // Helper badge shift hari ini untuk karyawan berdasarkan getTodayOutletRoster
  const getStaffTodayShiftInfo = (staffName?: string | null): {
    label: string;
    tone: "pagi" | "malam" | "off";
  } | null => {
    if (!todayRoster || !staffName) return null;
    const target = staffName.trim().toLowerCase();
    if (!target) return null;
    const offEntry = todayRoster.offOrLeaveStaff.find(
      (o) => o.name.trim().toLowerCase() === target,
    );
    if (offEntry) {
      return { label: offEntry.status || "OFF", tone: "off" };
    }
    const inMorning = todayRoster.morningStaff.some((n) => n.trim().toLowerCase() === target);
    const inNight = todayRoster.nightStaff.some((n) => n.trim().toLowerCase() === target);
    if (inMorning) return { label: "Pagi", tone: "pagi" };
    if (inNight) return { label: "Malam", tone: "malam" };
    return null;
  };

  const selectedStaffDescriptor = useMemo(() => {
    if (!selectedStaffProfile) return null;
    if (isValidFaceDescriptor(selectedStaffProfile.face_descriptor)) {
      return selectedStaffProfile.face_descriptor;
    }
    return getCachedFaceDescriptor(
      selectedStaffProfile.user_id,
      selectedStaffProfile.full_name,
    );
  }, [selectedStaffProfile]);

  const isFirstTimeEnrollmentNeeded =
    Boolean(selectedStaffProfile) && (!selectedStaffDescriptor || forceReEnrollMode);

  // Enroll First-Time (or Manager Re-Enroll) Real 128D Face Descriptor
  async function handleEnrollFaceDescriptor() {
    const staff = selectedStaffProfile;
    if (!staff) {
      toast.error("Pilih karyawan terlebih dahulu");
      return;
    }
    if (!isCameraActive) {
      toast.error("Aktifkan kamera terlebih dahulu untuk mendaftarkan wajah.");
      return;
    }

    setFaceRejectMessage(null);
    setIsEnrollingFace(true);
    setScanProgress(30);

    try {
      setScanProgress(10);
      const samples: number[][] = [];
      const scores: number[] = [];
      let attempts = 0;
      // Capture minimum 3 frame terpisah, tiap frame wajib detection score >= 0.75.
      for (let i = 0; i < FACE_ENROLL_SAMPLE_COUNT; i++) {
        if (i > 0) await new Promise((resolve) => setTimeout(resolve, 400));
        const captured = captureDetectionCanvasFrame() || captureLiveCanvasFrame();
        if (!captured) continue;
        attempts++;
        setScanProgress(20 + Math.round(((i + 1) / FACE_ENROLL_SAMPLE_COUNT) * 55));
        const detection = await extractFaceDescriptorFromElement(captured.canvas, {
          minScore: FACE_ENROLL_MIN_DETECTION_SCORE,
          inputSize: FACE_FAST_DETECT_INPUT_SIZE,
        });
        if (detection && detection.score >= FACE_ENROLL_MIN_DETECTION_SCORE) {
          samples.push(detection.descriptor);
          scores.push(detection.score);
          // Simpan snapshot frame terbaik untuk avatar.
          if (scores.length === 1 || detection.score > Math.max(...scores.slice(0, -1))) {
            setCapturedSnapshot(captured.canvas.toDataURL("image/jpeg", 0.45));
          }
        }
      }

      if (samples.length < FACE_ENROLL_SAMPLE_COUNT) {
        const msg = `Pendaftaran gagal: hanya ${samples.length}/${FACE_ENROLL_SAMPLE_COUNT} frame memenuhi skor deteksi minimal ${FACE_ENROLL_MIN_DETECTION_SCORE}. Hadapkan wajah lurus dan pastikan cahaya cukup, lalu coba lagi.`;
        setFaceRejectMessage(msg);
        toast.error(msg);
        return;
      }
      const centroid = computeFaceCentroid(samples, FACE_ENROLL_SAMPLE_COUNT);
      if (!centroid) {
        const msg = "Pendaftaran gagal: centroid wajah 128D tidak valid.";
        setFaceRejectMessage(msg);
        toast.error(msg);
        return;
      }
      const captured = captureLiveCanvasFrame();
      if (!captured) {
        toast.error("Kamera belum siap mengambil foto profil.");
        return;
      }
      setScanProgress(85);
      // Tulis descriptor ke server dulu; cache baru diperbarui setelah server
      // mengonfirmasi berhasil membaca ulang data yang ditulis.
      const outletBusinessId =
        (snapshot?.outlets as any[])?.find((o: any) => o.id === activeOutlet.id)?.business_id ||
        snapshot?.businessId;
      const persisted = await persistFaceDescriptor({
        userId: staff.user_id,
        fullName: staff.full_name,
        descriptor: centroid,
        businessId: outletBusinessId,
        outletId: activeOutlet.id,
      });
      saveCachedFaceDescriptor(staff.user_id, staff.full_name, persisted.descriptor);
      const profileSaved = await updateHRStaffProfile(staff.user_id, {
        full_name: staff.full_name,
        business_id: outletBusinessId,
        outlet_id: staff.outlet_id || activeOutlet.id,
        role: staff.role,
        job_title: staff.job_title,
        employment_status: staff.employment_status,
        avatar_url: captured.dataUrl,
        face_descriptor: centroid,
      });
      if (!profileSaved) {
        // Descriptor telah terverifikasi tersimpan; hanya update profil biasa gagal.
        console.warn("[handleEnrollFaceDescriptor] Descriptor tersimpan, update profil non-biometrik gagal.");
      }

      setStaffList((prev) =>
        prev.map((s) =>
          s.user_id === staff.user_id
            ? { ...s, avatar_url: captured.dataUrl, face_descriptor: centroid }
            : s,
        ),
      );
      setForceReEnrollMode(false);
      playSound("attendance_success");
      toast.success(`Wajah biometrik ${staff.full_name} berhasil didaftarkan!`, {
        description: `${FACE_ENROLL_SAMPLE_COUNT} frame valid (skor ${Math.min(...scores).toFixed(2)}–${Math.max(...scores).toFixed(2)}); descriptor tersimpan permanen di Supabase dan cache offline.`,
      });
    } catch (err: any) {
      console.error("[handleEnrollFaceDescriptor] Error:", err);
      toast.error(err?.message || "Gagal mendaftarkan biometrik wajah");
    } finally {
      setIsEnrollingFace(false);
      setScanProgress(0);
    }
  }

  /**
   * Muat ulang data absensi di latar belakang SETELAH lock pemindaian dilepas,
   * supaya absen karyawan ke-2 tidak tertahan di "Memverifikasi wajah asli"
   * menunggu refresh data/snapshot POS selesai.
   */
  function refreshAfterAttendance() {
    if (refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    void (async () => {
      try {
        await loadData();
        if (onRefresh) await onRefresh();
      } catch (err) {
        console.warn("[AttendancePage] Refresh pasca-absen gagal:", err);
      } finally {
        refreshInFlightRef.current = false;
      }
    })();
  }

  // Trigger Real Biometric Face Descriptor Match & Record Attendance (Tanpa PIN)
  async function handleScanAndVerify() {
    if (scanLockRef.current) return;
    const staff = selectedStaffProfile;
    if (!staff) {
      toast.error("Pilih karyawan terlebih dahulu");
      return;
    }

    const registeredDesc = selectedStaffDescriptor;
    if (!registeredDesc) {
      const msg = `${staff.full_name} belum mendaftarkan wajah biometrik. Daftarkan wajah terlebih dahulu.`;
      setFaceRejectMessage(msg);
      toast.error(msg);
      return;
    }

    // Kunci sesi pindai ini. Ganti karyawan / unmount menaikkan sessionId,
    // sehingga hasil sesi basi tidak pernah mencatat absensi.
    scanLockRef.current = true;
    scanCancelledRef.current = false;
    const sessionId = ++scanSessionRef.current;
    const isStale = () => sessionId !== scanSessionRef.current;

    setFaceRejectMessage(null);
    setLastMatchDistance(null);
    setIsScanning(true);
    setScanProgress(10);

    let recorded = false;
    try {
      // Kamera hangat dipakai langsung; bila sempat mati, dinyalakan ulang bersih.
      const video = await ensureVideoReady();
      if (isStale()) return;
      if (!video) {
        const msg = "Kamera belum aktif. Aktifkan kamera terlebih dahulu untuk verifikasi wajah asli.";
        setFaceRejectMessage(msg);
        toast.error(msg);
        return;
      }

      // Model dimuat di luar timeout guard (hanya lambat pada pemakaian pertama).
      const modelsOk = await ensureFaceModelsLoaded();
      if (isStale()) return;
      if (!modelsOk) throw new Error("Model biometrik wajah belum siap dimuat.");
      setScanProgress(25);

      const otherCandidates = branchStaffProfiles
        .filter((candidate) => candidate.user_id !== staff.user_id)
        .map((candidate) => ({
          userId: candidate.user_id,
          fullName: candidate.full_name,
          descriptor:
            parseFaceDescriptor(candidate.face_descriptor) ||
            getCachedFaceDescriptor(candidate.user_id, candidate.full_name),
        }));

      // Best-of-3 quick capture + cross-check antar karyawan (via
      // crossCheckFaceIdentity di dalam verifyFaceBestOfFrames), dijaga timeout 4 detik.
      let cancelled = false;
      const bestOf = await withFaceVerifyTimeout(
        verifyFaceBestOfFrames({
          selected: { userId: staff.user_id, fullName: staff.full_name, descriptor: registeredDesc },
          others: otherCandidates,
          maxFrames: FACE_VERIFY_MAX_FRAMES,
          frameGapMs: FACE_VERIFY_FRAME_GAP_MS,
          threshold: FACE_MATCH_THRESHOLD,
          isCancelled: () => cancelled || scanCancelledRef.current || isStale(),
          onFrame: (i) => {
            if (!isStale()) setScanProgress(35 + Math.round((i / FACE_VERIFY_MAX_FRAMES) * 45));
          },
          extractFrame: async () => {
            const frame = captureDetectionCanvasFrame();
            if (!frame) return null;
            return extractFaceDescriptorFromElement(frame.canvas, {
              minScore: FACE_VERIFY_MIN_DETECTION_SCORE,
              inputSize: FACE_FAST_DETECT_INPUT_SIZE,
            });
          },
        }),
        FACE_VERIFY_TIMEOUT_MS,
        () => {
          cancelled = true;
        },
      );
      if (isStale()) return;

      if (bestOf.status === "no_face" || !bestOf.best) {
        const msg =
          "Wajah tidak terdeteksi jelas di kamera. Posisikan wajah lurus di tengah frame dengan pencahayaan cukup.";
        setFaceRejectMessage(msg);
        toast.error(msg);
        return;
      }

      setScanProgress(85);
      const matchResult = bestOf.best.match;
      const identityCheck = bestOf.best.identity;
      setLastMatchDistance(matchResult.distance);

      // Fail-closed: invalid descriptors/detection or distance > 0.48 means
      // strictly no attendance write can happen.
      if (!matchResult.matched) {
        const rejectMsg = `Wajah tidak cocok dengan ${staff.full_name}. Pastikan yang absen adalah pemilik akun.`;
        setFaceRejectMessage(rejectMsg);
        toast.error(rejectMsg, {
          description: `Jarak ${Number.isFinite(matchResult.distance) ? matchResult.distance.toFixed(3) : "tidak valid"} (batas ${FACE_MATCH_THRESHOLD.toFixed(2)}); skor kecocokan ${matchResult.similarityPct}%.`,
        });
        return;
      }

      // Cross-check antar karyawan: lebih mirip karyawan lain, atau selisih < 0.05 -> tolak.
      if (identityCheck.rejected) {
        const closestName = identityCheck.closestOther?.fullName;
        const rejectMsg = closestName
          ? `Wajah tidak cocok dengan ${staff.full_name}. Lebih mirip ${closestName}. Pastikan yang absen adalah pemilik akun.`
          : identityCheck.message || `Wajah tidak cocok dengan ${staff.full_name}.`;
        setFaceRejectMessage(rejectMsg);
        if (identityCheck.closestOther) {
          setLastMatchDistance(identityCheck.closestOther.distance);
        }
        toast.error(rejectMsg, {
          description: `Jarak ${matchResult.distance.toFixed(3)} · skor kecocokan ${matchResult.similarityPct}%.`,
        });
        return;
      }

      if (bestOf.status !== "matched") return; // fail-closed

      setScanProgress(100);
      // Canvas reusable masih berisi frame yang lolos (loop langsung berhenti saat cocok).
      const snapshotCanvas = getSharedDetectionCanvas();
      const snapshotUrl =
        snapshotCanvas && snapshotCanvas.width > 0
          ? snapshotCanvas.toDataURL("image/jpeg", 0.45)
          : captureLiveCanvasFrame()?.dataUrl || "";
      setCapturedSnapshot(snapshotUrl);

      const result = await recordAttendance({
        userId: staff.user_id,
        staffName: staff.full_name,
        outletId: activeOutlet.id,
        outletName: activeOutlet.name || "Outlet Cabang",
        type: tab === "out" ? "out" : "in",
        faceSnapshotUrl: snapshotUrl,
      });
      recorded = true;

      playSound("attendance_success");
      setSuccessRecord(result);
      const statusLabel =
        result.status === "late"
          ? `Terlambat ${result.late_minutes ? `(${result.late_minutes} menit)` : ""}`
          : "Tepat Waktu";
      toast.success(
        `Absensi ${tab === "out" ? "Keluar" : "Masuk"} berhasil dicatat! Status: ${statusLabel}`,
      );
    } catch (err: any) {
      if (isFaceVerifyTimeoutError(err)) {
        console.warn("[handleScanAndVerify] Verifikasi wajah melewati batas waktu 4 detik.");
        if (!isStale()) {
          playSound("error_alert");
          setFaceRejectMessage(FACE_VERIFY_TIMEOUT_MESSAGE);
          toast.error(FACE_VERIFY_TIMEOUT_MESSAGE);
        }
      } else {
        console.error("[handleScanAndVerify] Error:", err);
        if (!isStale()) {
          playSound("error_alert");
          toast.error(err?.message || "Gagal memverifikasi absensi wajah");
        }
      }
    } finally {
      // Hanya sesi aktif yang boleh melepas lock (sesi basi sudah dibersihkan
      // oleh resetScanLocks saat ganti karyawan).
      if (!isStale()) {
        scanCancelledRef.current = true;
        scanLockRef.current = false;
        setIsScanning(false);
        setScanProgress(0);
      }
      if (recorded) {
        // Absensi selesai: ringLightActive false + backlight normal, lalu siklus
        // baru langsung mengukur ulang luma untuk karyawan berikutnya.
        resetRingLightCycle();
        refreshAfterAttendance();
      }
    }
  }

  return (
    <div className="space-y-3 pb-6">
      {/* Hidden canvas for image capture */}
      <canvas ref={canvasRef} className="hidden" />

      {/* Compact Top Bar: Title + Navigation Tabs */}
      <div className="rounded-2xl border border-border bg-card px-3.5 py-2.5 shadow-xs">
        <div className="flex flex-col gap-2.5 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <UserCheck className="size-4.5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-primary font-bold text-[11px] uppercase tracking-wider">
                <Store className="size-3 shrink-0" />
                <span className="truncate">
                  {activeOutlet.name} · {t("att.biometric_badge", "Biometrik Wajah Asli")}
                </span>
              </div>
              <h1 className="text-base sm:text-lg font-black tracking-tight truncate">
                {t("att.page_title", "Absensi & Jadwal Shift Karyawan")}
              </h1>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-muted/60 p-1 border border-border">
            <button
              type="button"
              onClick={() => setTab("in")}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-all cursor-pointer ${
                tab === "in"
                  ? "bg-primary text-primary-foreground shadow-brand"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Camera className="size-3.5" />
              <span>{t("att.tab_in", "Absensi Masuk")}</span>
            </button>

            <button
              type="button"
              onClick={() => setTab("out")}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-all cursor-pointer ${
                tab === "out"
                  ? "bg-primary text-primary-foreground shadow-brand"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <LogOut className="size-3.5" />
              <span>{t("att.tab_out", "Absensi Keluar")}</span>
            </button>

            <button
              type="button"
              onClick={() => setTab("history")}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-all cursor-pointer ${
                tab === "history"
                  ? "bg-primary text-primary-foreground shadow-brand"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Clock className="size-3.5" />
              <span>{t("att.tab_history", "Riwayat")}</span>
            </button>

            <button
              type="button"
              onClick={() => setTab("shifts")}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-all cursor-pointer ${
                tab === "shifts"
                  ? "bg-primary text-primary-foreground shadow-brand"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Calendar className="size-3.5" />
              <span>{t("att.tab_shifts", "Jadwal Shift")}</span>
            </button>
          </div>
        </div>
      </div>

      {/* ======================================================== */}
      {/* 1 & 2. ABSENSI MASUK & KELUAR — 2 KOLOM KOMPAK TABLET     */}
      {/* ======================================================== */}
      {(tab === "in" || tab === "out") && (
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
          {/* KOLOM KIRI (md:col-span-5): Kamera Kompak (max-w-[260px] aspect-[4/3] mx-auto) */}
          <div
            className={cn(
              "md:col-span-5 rounded-2xl border p-4 shadow-xs space-y-3 transition-colors",
              // Saat Ring-Light aktif, seluruh panel di sekeliling kamera menjadi
              // putih terang penuh supaya cahaya layar benar-benar menerangi wajah.
              ringLightActive ? "border-white bg-white" : "border-border bg-card",
            )}
          >
            <div className="flex items-center justify-between border-b border-border/70 pb-2">
              <div className="flex items-center gap-1.5">
                <ShieldCheck className="size-4 text-primary shrink-0" />
                <h3 className={cn("font-bold text-xs sm:text-sm", ringLightActive && "text-slate-900")}>
                  {tab === "in"
                    ? t("att.cam_in", "Kamera Masuk Kerja")
                    : t("att.cam_out", "Kamera Pulang Shift")}
                </h3>
              </div>
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold",
                  scanStatusLabel === "Siap Pindai"
                    ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                    : "bg-muted text-muted-foreground",
                )}
              >
                <span
                  className={cn(
                    "size-1.5 rounded-full",
                    scanStatusLabel === "Siap Pindai" ? "bg-emerald-500 animate-pulse" : "bg-muted-foreground",
                  )}
                />
                {scanStatusLabel}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
              <span className={cn("font-semibold", ringLightActive ? "text-slate-900" : "text-muted-foreground")}>
                Lampu Layar
              </span>
              <div className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5">
                {(
                  [
                    { id: "auto", label: "Auto" },
                    { id: "on", label: "Nyala" },
                    { id: "off", label: "Mati" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setRingLightMode(opt.id)}
                    className={cn(
                      "rounded-md px-2 py-0.5 font-bold transition-colors",
                      ringLightMode === opt.id
                        ? "bg-primary text-primary-foreground"
                        : ringLightActive
                          ? "text-slate-700 hover:text-slate-900"
                          : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {ringLightActive && (
              <div className="rounded-lg border border-slate-300 bg-slate-100 px-2.5 py-1 text-[10px] font-bold text-slate-900">
                Cahaya Redup · Lampu Layar + Backlight 100% Aktif
              </div>
            )}

            {/* Compact Camera Frame (max-w-[260px] aspect-[4/3] mx-auto) */}
            <div
              className={cn(
                "relative max-w-[260px] aspect-[4/3] w-full mx-auto overflow-hidden rounded-xl bg-slate-950 border-2 shadow-inner flex items-center justify-center transition-all",
                ringLightActive
                  ? "border-white ring-[6px] ring-white shadow-[0_0_36px_rgba(255,255,255,0.85)]"
                  : "border-border/80",
              )}
            >
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className={`size-full object-cover scale-x-[-1] ${isCameraActive ? "block" : "hidden"}`}
              />

              {!isCameraActive && (
                <div className="relative z-10 text-center p-3 space-y-2">
                  <div className="mx-auto flex size-10 items-center justify-center rounded-xl bg-white/10 text-white/85 border border-white/15">
                    <Camera className="size-5" />
                  </div>
                  <p className="text-xs font-bold text-white/95 leading-snug">
                    {cameraError || t("att.cam_inactive", "Kamera Belum Aktif")}
                  </p>
                  <Button
                    type="button"
                    onClick={() => void startCamera()}
                    size="sm"
                    className="h-7 rounded-lg text-xs font-bold gap-1 shadow-brand"
                  >
                    <Camera className="size-3.5" />
                    {t("att.enable_cam", "Aktifkan Kamera")}
                  </Button>
                </div>
              )}

              {/* Compact Oval Face Guide */}
              {isCameraActive && (
                <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center">
                  <div
                    className={cn(
                      "w-28 h-36 rounded-full border-2 transition-all relative",
                      isScanning || isEnrollingFace
                        ? "border-emerald-400 scale-105"
                        : faceRejectMessage
                          ? "border-rose-500"
                          : "border-primary/70",
                    )}
                  />
                  <div className="mt-1.5 rounded-full bg-black/65 px-2.5 py-0.5 text-[10px] font-bold text-white">
                    {isScanning || isEnrollingFace
                      ? `Memindai... ${scanProgress}%`
                      : "Posisikan Wajah Lurus"}
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between text-[11px] text-muted-foreground pt-0.5">
              <span>{t("att.no_pin_biometric", "Tanpa PIN · Verifikasi Biometrik")}</span>
              <button
                type="button"
                onClick={() => void startCamera()}
                className="text-primary hover:underline font-bold flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="size-3" />
                {t("att.refresh_cam", "Refresh Kamera")}
              </button>
            </div>
          </div>

          {/* KOLOM KANAN (md:col-span-7): Pilih Staf, Status Kecocokan Wajah & Tombol Aksi */}
          <div className="md:col-span-7 rounded-2xl border border-border bg-card p-4 shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-border/70 pb-2">
              <div>
                <h3 className="font-bold text-sm">
                  {t("att.select_staff_title", "Pilih Karyawan & Verifikasi Wajah")}
                </h3>
                <p className="text-[11px] text-muted-foreground">
                  {t("att.active_branch", "Cabang aktif")}: <strong>{activeOutlet.name}</strong> ({t("att.grace_note", "Toleransi keterlambatan 15 menit")})
                </p>
              </div>
              {selectedStaffDescriptor && canManageFaceReEnroll && !forceReEnrollMode && (
                <button
                  type="button"
                  onClick={() => setForceReEnrollMode(true)}
                  className="rounded-lg border border-border bg-secondary/70 hover:bg-secondary px-2.5 py-1 text-[11px] font-bold text-foreground cursor-pointer shrink-0"
                >
                  {t("att.reenroll_btn", "Daftar Ulang Wajah")}
                </button>
              )}
            </div>

            {/* Ringkasan Kompak Jadwal Shift Hari Ini (Sumber HR getTodayOutletRoster) */}
            <div className="rounded-xl border border-border/80 bg-muted/25 px-3 py-2 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-foreground">
                  <Calendar className="size-3.5 text-primary shrink-0" />
                  <span>{t("att.today_roster_title", "Jadwal Shift Hari Ini")}</span>
                </span>
                <span className="text-[11px] text-muted-foreground font-medium">
                  {new Date().toLocaleDateString("id-ID", {
                    weekday: "short",
                    day: "2-digit",
                    month: "short",
                  })}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                <div className="rounded-lg border border-border/60 bg-card px-2.5 py-1.5 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="inline-block rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-primary">
                        Shift Pagi
                      </span>
                      <span className="text-[11px] font-semibold text-muted-foreground">
                        {shiftHoursMeta.morningHours}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs font-semibold text-foreground truncate">
                      {todayRoster?.morningStaff && todayRoster.morningStaff.length > 0
                        ? todayRoster.morningStaff.join(", ")
                        : "Belum dijadwalkan"}
                    </p>
                  </div>
                </div>

                <div className="rounded-lg border border-border/60 bg-card px-2.5 py-1.5 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="inline-block rounded bg-secondary px-1.5 py-0.5 text-[10px] font-bold text-foreground/85">
                        Shift Malam
                      </span>
                      <span className="text-[11px] font-semibold text-muted-foreground">
                        {shiftHoursMeta.nightHours}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs font-semibold text-foreground truncate">
                      {todayRoster?.nightStaff && todayRoster.nightStaff.length > 0
                        ? todayRoster.nightStaff.join(", ")
                        : "Belum dijadwalkan"}
                    </p>
                  </div>
                </div>
              </div>

              {todayRoster?.offOrLeaveStaff && todayRoster.offOrLeaveStaff.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-border/50 text-[11px]">
                  <span className="font-bold text-muted-foreground">Libur / OFF:</span>
                  {todayRoster.offOrLeaveStaff.map((offItem, idx) => (
                    <span
                      key={`${offItem.name}-${idx}`}
                      className="inline-flex items-center rounded bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300"
                    >
                      {offItem.name}
                      {offItem.status && offItem.status !== "OFF" ? ` (${offItem.status})` : ""}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Quick Staff Selection Pills */}
            <div className="flex flex-wrap gap-1.5">
              {branchStaffProfiles.map((st) => {
                const isSelected = selectedStaffId === st.user_id;
                const hasFace =
                  isValidFaceDescriptor(st.face_descriptor) ||
                  Boolean(getCachedFaceDescriptor(st.user_id, st.full_name));
                const shiftBadge = getStaffTodayShiftInfo(st.full_name);
                return (
                  <button
                    key={st.user_id}
                    type="button"
                    onClick={() => {
                      playSound("tap_item");
                      setSelectedStaffId(st.user_id);
                    }}
                    className={cn(
                      "px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 active:scale-95",
                      isSelected
                        ? "bg-primary text-primary-foreground border-primary shadow-xs"
                        : "bg-secondary/50 hover:bg-secondary text-foreground border-border/80",
                    )}
                  >
                    <span
                      className={cn(
                        "size-2 rounded-full shrink-0",
                        hasFace
                          ? isSelected
                            ? "bg-white"
                            : "bg-emerald-500"
                          : "bg-rose-500",
                      )}
                    />
                    <span>{st.full_name}</span>
                    {shiftBadge && (
                      <span
                        className={cn(
                          "rounded px-1.5 py-0.5 text-[10px] font-black leading-none",
                          isSelected
                            ? "bg-white/20 text-white"
                            : shiftBadge.tone === "pagi"
                              ? "bg-primary/10 text-primary"
                              : shiftBadge.tone === "malam"
                                ? "bg-muted text-foreground/80"
                                : "bg-rose-500/15 text-rose-700 dark:text-rose-300",
                        )}
                      >
                        {shiftBadge.label}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Selected Staff Status & Biometric Badge */}
            {(() => {
              const cur = selectedStaffProfile;
              if (!cur) return null;
              const selectedShiftBadge = getStaffTodayShiftInfo(cur.full_name);
              const todayStr = formatLocalDateWIB();
              const todayInRecord = attendances.find(
                (a) => a.user_id === selectedStaffId && a.type === "in" && a.date === todayStr,
              );
              const todayOutRecord = attendances.find(
                (a) => a.user_id === selectedStaffId && a.type === "out" && a.date === todayStr,
              );
              const inTime = todayInRecord?.check_in_time || todayInRecord?.created_at;
              const outTime = todayOutRecord?.check_out_time || todayOutRecord?.created_at;

              return (
                <div className="rounded-xl border border-border/80 bg-muted/20 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {cur.avatar_url ? (
                        <img
                          src={cur.avatar_url}
                          alt={cur.full_name}
                          className="size-10 rounded-lg object-cover border border-border shrink-0"
                        />
                      ) : (
                        <div className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary font-black text-sm shrink-0">
                          {cur.full_name ? cur.full_name.charAt(0).toUpperCase() : "U"}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h4 className="font-bold text-sm text-foreground truncate">
                            {cur.full_name}
                          </h4>
                          {selectedShiftBadge && (
                            <span
                              className={cn(
                                "inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold border leading-none",
                                selectedShiftBadge.tone === "pagi"
                                  ? "bg-primary/10 text-primary border-primary/25"
                                  : selectedShiftBadge.tone === "malam"
                                    ? "bg-secondary text-foreground/85 border-border"
                                    : "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30",
                              )}
                            >
                              {selectedShiftBadge.label}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground truncate">
                          {cur.job_title} · {cur.employment_status}
                        </p>
                      </div>
                    </div>

                    <span
                      className={cn(
                        "rounded-full px-2.5 py-1 text-[11px] font-bold whitespace-nowrap shrink-0 border",
                        selectedStaffDescriptor
                          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30"
                          : "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30",
                      )}
                    >
                      {selectedStaffDescriptor
                        ? t("att.face_registered", "Wajah Terdaftar")
                        : t("att.face_unregistered", "Wajah Belum Terdaftar")}
                    </span>
                  </div>

                  {/* Ringkasan Kehadiran Hari Ini (Tanpa Data Gaji) */}
                  <div className="border-t border-border/60 pt-2 grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <span className="text-muted-foreground text-[11px] block">
                        {t("att.check_in_time", "Jam Masuk:")}
                      </span>
                      <strong className="text-foreground">
                        {inTime
                          ? new Date(inTime).toLocaleTimeString("id-ID", {
                              hour: "2-digit",
                              minute: "2-digit",
                            })
                          : "-"}
                      </strong>
                    </div>
                    <div>
                      <span className="text-muted-foreground text-[11px] block">
                        {t("att.check_out_time", "Jam Keluar:")}
                      </span>
                      <strong className="text-foreground">
                        {outTime
                          ? new Date(outTime).toLocaleTimeString("id-ID", {
                              hour: "2-digit",
                              minute: "2-digit",
                            })
                          : "-"}
                      </strong>
                    </div>
                    <div>
                      <span className="text-muted-foreground text-[11px] block">
                        {t("att.today_status", "Status Kehadiran Hari Ini:")}
                      </span>
                      <span
                        className={cn(
                          "inline-block mt-0.5 px-1.5 py-0.5 rounded text-[11px] font-bold",
                          todayInRecord?.status === "on_time"
                            ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                            : todayInRecord?.status === "late"
                              ? "bg-rose-500/10 text-rose-600 dark:text-rose-400"
                              : "bg-muted text-muted-foreground",
                        )}
                      >
                        {todayInRecord
                          ? todayInRecord.status === "late"
                            ? t("att.status_late", "Terlambat")
                            : t("att.status_on_time", "Tepat Waktu")
                          : t("att.status_not_yet", "Belum Absen")}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Alert Penolakan Biometrik jika Wajah Tidak Cocok */}
            {faceRejectMessage && (
              <div
                role="alert"
                className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-xs font-bold text-rose-700 dark:text-rose-300 flex items-start gap-2"
              >
                <AlertTriangle className="size-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                <div className="space-y-0.5">
                  <p>{faceRejectMessage}</p>
                  {lastMatchDistance !== null && (
                    <p className="text-[11px] font-medium opacity-85">
                      Jarak vektor: {Number.isFinite(lastMatchDistance) ? lastMatchDistance.toFixed(3) : "tidak valid"}
                      {" · "}Skor kecocokan: {Number.isFinite(lastMatchDistance)
                        ? Math.max(0, Math.min(99, Math.round((1 - lastMatchDistance) * 100)))
                        : 0}% (batas {FACE_MATCH_THRESHOLD.toFixed(2)})
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Mode Daftarkan Wajah Pertama Kali vs Tombol Absen */}
            {isFirstTimeEnrollmentNeeded ? (
              <div className="rounded-xl border border-primary/30 bg-primary/5 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-foreground">
                    {forceReEnrollMode
                      ? `Perbarui Biometrik Wajah — ${selectedStaffProfile?.full_name}`
                      : `Daftarkan Wajah Pertama Kali — ${selectedStaffProfile?.full_name}`}
                  </p>
                  {forceReEnrollMode && (
                    <button
                      type="button"
                      onClick={() => setForceReEnrollMode(false)}
                      className="text-[11px] font-bold text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      Batal
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Karyawan yang belum mendaftarkan wajah tidak dapat langsung absen. Hadapkan wajah{" "}
                  <strong>{selectedStaffProfile?.full_name}</strong> ke kamera untuk menyimpan
                  vektor biometrik 128-angka pertama kali.
                </p>
                <Button
                  type="button"
                  size="lg"
                  onClick={handleEnrollFaceDescriptor}
                  disabled={isEnrollingFace || !selectedStaffId}
                  className="w-full h-11 rounded-xl font-bold shadow-brand gap-2 text-xs sm:text-sm active:scale-95 transition-transform duration-100"
                >
                  {isEnrollingFace ? (
                    <>
                      <RefreshCw className="size-4 animate-spin" />
                      <span>Menyimpan Vektor Wajah ({scanProgress}%)...</span>
                    </>
                  ) : (
                    <>
                      <Camera className="size-4" />
                      <span>Daftarkan Wajah {selectedStaffProfile?.full_name}</span>
                    </>
                  )}
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                size="lg"
                onClick={handleScanAndVerify}
                disabled={isScanning || !selectedStaffId}
                className="w-full h-11 rounded-xl font-bold shadow-brand gap-2 text-xs sm:text-sm active:scale-95 transition-transform duration-100"
              >
                {isScanning ? (
                  <>
                    <RefreshCw className="size-4 animate-spin" />
                    <span>Memverifikasi Wajah Asli ({scanProgress}%)...</span>
                  </>
                ) : (
                  <>
                    <Camera className="size-4" />
                    <span>
                      {tab === "in"
                        ? t("att.verify_in_btn", "Verifikasi Wajah & Absen Masuk")
                        : t("att.verify_out_btn", "Verifikasi Wajah & Absen Pulang")}
                    </span>
                  </>
                )}
              </Button>
            )}
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* 3. RIWAYAT ABSENSI                                       */}
      {/* ======================================================== */}
      {tab === "history" && (
        <div className="rounded-[2rem] border border-border bg-card p-6 shadow-soft space-y-4">
          <div className="flex items-center justify-between border-b border-border pb-3">
            <div>
              <h3 className="font-bold text-base">Riwayat Kehadiran Cabang</h3>
              <p className="text-xs text-muted-foreground">
                Semua log absensi biometrik wajah yang tercatat di {activeOutlet.name}
              </p>
            </div>
            <span className="text-xs font-bold text-muted-foreground">
              Total {attendances.length} Catatan
            </span>
          </div>

          {attendances.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border p-12 text-center text-xs text-muted-foreground">
              Belum ada riwayat absensi tercatat di cabang ini.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/40 font-bold text-muted-foreground border-b border-border">
                  <tr>
                    <th className="px-4 py-3">Verifikasi Wajah</th>
                    <th className="px-4 py-3">Nama Karyawan</th>
                    <th className="px-4 py-3">Tipe</th>
                    <th className="px-4 py-3">Waktu Absen</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Device</th>
                    <th className="px-4 py-3">Catatan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {attendances.map((item, idx) => {
                    const time = item.check_in_time || item.check_out_time || item.created_at;
                    const dateFormatted = new Date(time).toLocaleDateString("id-ID", {
                      day: "2-digit",
                      month: "short",
                      year: "numeric",
                    });
                    const timeFormatted = new Date(time).toLocaleTimeString("id-ID", {
                      hour: "2-digit",
                      minute: "2-digit",
                    });

                    return (
                      <tr key={`att-hist-${item.id || idx}-${idx}`} className="hover:bg-muted/20">
                        {/* Snapshot thumbnail */}
                        <td className="px-4 py-3">
                          {item.face_snapshot_url || item.id ? (
                            <button
                              onClick={async () => {
                                // Selfie dimuat on-demand (tidak ikut query daftar).
                                const url =
                                  item.face_snapshot_url ||
                                  (await fetchAttendanceFaceSnapshot(item.id).catch(() => null));
                                if (!url) {
                                  toast.error("Foto verifikasi wajah tidak tersedia");
                                  return;
                                }
                                setPreviewImage({ url, name: item.staff_name });
                              }}
                              className="size-10 rounded-xl overflow-hidden border border-border hover:ring-2 hover:ring-primary transition-all flex items-center justify-center bg-muted/40"
                              title="Klik untuk perbesar foto wajah"
                            >
                              {item.face_snapshot_url ? (
                                <img
                                  src={item.face_snapshot_url}
                                  alt={item.staff_name}
                                  className="size-full object-cover"
                                />
                              ) : (
                                <UserCheck className="size-4 text-muted-foreground" />
                              )}
                            </button>
                          ) : (
                            <div className="size-10 rounded-xl bg-muted/40 border border-border flex items-center justify-center text-muted-foreground">
                              <UserCheck className="size-4" />
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3 font-bold text-foreground">{item.staff_name}</td>

                        <td className="px-4 py-3">
                          <span
                            className={`inline-block rounded-md px-2 py-0.5 font-bold uppercase text-[0.68rem] ${
                              item.type === "in"
                                ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                                : "bg-muted text-foreground/75"
                            }`}
                          >
                            {item.type === "in" ? "Masuk" : "Keluar"}
                          </span>
                        </td>

                        <td className="px-4 py-3">
                          <span className="font-semibold text-foreground block">
                            {timeFormatted}
                          </span>
                          <span className="text-[0.68rem] text-muted-foreground">
                            {dateFormatted}
                          </span>
                        </td>

                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.68rem] font-bold ${
                              item.status === "on_time"
                                ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                                : "bg-muted text-foreground/75"
                            }`}
                          >
                            <span
                              className={`size-1.5 rounded-full ${
                                item.status === "on_time" ? "bg-emerald-500" : "bg-muted-foreground"
                              }`}
                            />
                            {item.status === "on_time"
                              ? "Tepat Waktu"
                              : item.late_minutes
                                ? `Terlambat (${item.late_minutes} mnt)`
                                : "Terlambat"}
                          </span>
                        </td>

                        <td className="px-4 py-3 text-muted-foreground text-[0.68rem] max-w-xs truncate">
                          {item.device}
                        </td>

                        <td className="px-4 py-3 text-muted-foreground text-[0.72rem]">
                          {item.notes || "-"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ======================================================== */}
      {/* 4. JADWAL SHIFT KARYAWAN                                 */}
      {/* ======================================================== */}
      {tab === "shifts" && (
        <div className="rounded-[2rem] border border-border bg-card p-6 shadow-soft space-y-4">
          <div className="border-b border-border pb-3">
            <h3 className="font-bold text-base">Jadwal Shift Kerja Operasional</h3>
            <p className="text-xs text-muted-foreground">
              Konfigurasi jam kerja dan penugasan shift karyawan di {activeOutlet.name}
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            {shifts.map((s, idx) => (
              <div
                key={`shift-card-${s.id || idx}-${idx}`}
                className="rounded-2xl border border-border bg-muted/15 p-5 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="font-black text-sm text-foreground">{s.shift_name}</span>
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[0.68rem] font-bold text-primary">
                    Toleransi: {s.grace_period_minutes} mnt
                  </span>
                </div>

                <div className="space-y-1">
                  <span className="text-[0.68rem] text-muted-foreground font-semibold uppercase">
                    Jam Kerja
                  </span>
                  <p className="text-lg font-mono font-bold text-foreground">
                    {s.start_time} - {s.end_time} WIB
                  </p>
                </div>

                <div className="border-t border-border/60 pt-3">
                  <span className="text-[0.68rem] text-muted-foreground font-semibold block mb-1.5">
                    Karyawan Ditugaskan
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {staffList.slice(0, 3).map((st) => (
                      <span
                        key={st.user_id}
                        className="rounded-lg bg-card border border-border px-2 py-1 text-[0.68rem] font-bold text-foreground"
                      >
                        {st.full_name}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Read-Only Weekly Roster Schedule Matrix */}
          {rosterSchedule && rosterSchedule.weeks && rosterSchedule.weeks.length > 0 && (
            <div className="mt-6 rounded-2xl border border-border bg-card p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-border pb-3">
                <div>
                  <h4 className="font-black text-sm uppercase tracking-wide text-foreground">
                    Matriks Jadwal Shift Mingguan — {activeOutlet.name}
                  </h4>
                  <p className="text-xs text-muted-foreground">
                    Jadwal rotasi shift mingguan tersinkronisasi langsung dari HQ.
                  </p>
                </div>
                <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <span className="size-2 rounded-full bg-rose-500 inline-block" />
                    Pagi
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="size-2 rounded-full bg-primary inline-block" />
                    Malam
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="size-2 rounded-full bg-sky-500 inline-block" />
                    OFF
                  </span>
                </div>
              </div>

              <div className="space-y-4">
                {rosterSchedule.weeks.map((week) => (
                  <div
                    key={week.weekNumber}
                    className="rounded-xl border border-border overflow-hidden"
                  >
                    <div className="bg-muted/40 px-3 py-1.5 text-xs font-bold text-foreground flex items-center justify-between border-b border-border">
                      <span>Minggu {week.weekNumber}</span>
                      <span className="text-[11px] font-mono text-muted-foreground font-normal">
                        {week.startDate} s/d {week.endDate}
                      </span>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="bg-muted/20 border-b border-border text-muted-foreground font-bold">
                            <th className="px-3 py-2 w-32 border-r border-border">Slot Shift</th>
                            {week.days.map((d) => (
                              <th
                                key={d.dateStr}
                                className={`px-2 py-2 text-center border-r border-border min-w-[90px] ${
                                  d.isToday
                                    ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-black ring-1 ring-emerald-500/30"
                                    : d.isCurrentMonth
                                      ? "text-foreground"
                                      : "text-muted-foreground/40 bg-muted/5"
                                }`}
                              >
                                <div className="flex items-center justify-center gap-1">
                                  <span>{d.dayName}</span>
                                  {d.isToday && (
                                    <span className="bg-emerald-600 text-white text-[8px] px-1 py-0.2 rounded font-black uppercase">
                                      HARI INI
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] font-mono font-semibold text-muted-foreground">
                                  {d.dayLabel || `Tgl ${d.dayNumber}`}
                                </div>
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {week.rows.map((row) => {
                            const isPagi = row.shiftType === "pagi";
                            const isOff = row.shiftType === "off";
                            return (
                              <tr
                                key={row.id}
                                className="border-b border-border hover:bg-muted/10 transition-colors"
                              >
                                <td className="px-3 py-2 font-bold border-r border-border">
                                  <span
                                    className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-bold ${
                                      isPagi
                                        ? "bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20"
                                        : isOff
                                        ? "bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/20"
                                        : "bg-muted text-foreground"
                                    }`}
                                  >
                                    {row.label}
                                  </span>
                                </td>
                                {week.days.map((d) => {
                                  const cell = row.days[d.dateStr];
                                  if (!cell || !cell.staffName || cell.staffName === "-") {
                                    return (
                                      <td
                                        key={d.dateStr}
                                        className="p-1.5 text-center border-r border-border text-muted-foreground/40"
                                      >
                                        -
                                      </td>
                                    );
                                  }
                                  const isCellOff =
                                    cell.status === "OFF" || cell.shiftType === "off";
                                  const isCellSakit = cell.status === "SAKIT";
                                  const isCellIzin = cell.status === "IZIN";

                                  return (
                                    <td
                                      key={d.dateStr}
                                      className="p-1.5 text-center border-r border-border"
                                    >
                                      <div
                                        className={`rounded-lg px-1.5 py-1 text-[11px] font-bold truncate ${
                                          isCellOff
                                            ? "bg-sky-500/10 text-sky-700 dark:text-sky-300"
                                            : isCellSakit
                                            ? "bg-muted text-foreground/75"
                                            : isCellIzin
                                            ? "bg-muted text-foreground/75"
                                            : isPagi
                                            ? "bg-rose-500/5 text-foreground"
                                            : "bg-muted/30 text-foreground"
                                        }`}
                                      >
                                        {cell.staffName}
                                        {cell.status !== "NORMAL" && (
                                          <span className="block text-[8.5px] font-semibold uppercase">
                                            [{cell.status}]
                                          </span>
                                        )}
                                      </div>
                                    </td>
                                  );
                                })}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ======================================================== */}
      {/* SUCCESS CONFIRMATION MODAL                               */}
      {/* ======================================================== */}
      {successRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="pos-modal-enter w-full max-w-sm rounded-[2rem] border border-border bg-card p-6 shadow-float text-center space-y-4">
            <SuccessCheckAnimation />

            <div>
              <h3 className="text-lg font-black">
                Absensi {successRecord.type === "in" ? "Masuk" : "Keluar"} Berhasil!
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Biometrik wajah terverifikasi secara sah ke sistem HR.
              </p>
            </div>

            {/* Snapshot Preview */}
            {successRecord.face_snapshot_url && (
              <div className="mx-auto size-32 rounded-2xl overflow-hidden border-2 border-primary/30 shadow-md">
                <img
                  src={successRecord.face_snapshot_url}
                  alt={successRecord.staff_name}
                  className="size-full object-cover"
                />
              </div>
            )}

            {/* Attendance Details Card */}
            <div className="rounded-xl bg-muted/30 p-3 text-left text-xs space-y-1.5 border border-border/60">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Karyawan:</span>
                <strong className="text-foreground">{successRecord.staff_name}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Waktu:</span>
                <span className="font-mono font-bold text-foreground">
                  {new Date(successRecord.created_at).toLocaleTimeString("id-ID")}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Outlet:</span>
                <span className="text-foreground">{successRecord.outlet_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Status Kehadiran:</span>
                <span
                  className={`font-bold ${
                    successRecord.status === "on_time"
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-foreground/75"
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className={`w-2 h-2 rounded-full inline-block shrink-0 ${
                        successRecord.status === "on_time" ? "bg-emerald-500" : "bg-muted-foreground"
                      }`}
                    />
                    {successRecord.status === "on_time"
                      ? "Tepat Waktu"
                      : `Terlambat ${successRecord.late_minutes ? `(${successRecord.late_minutes} menit)` : ""}`}
                  </span>
                </span>
              </div>
            </div>

            <Button
              className="w-full rounded-xl font-bold shadow-brand"
              onClick={() => setSuccessRecord(null)}
            >
              Selesai & Tutup
            </Button>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* IMAGE ENLARGEMENT MODAL                                  */}
      {/* ======================================================== */}
      {previewImage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="relative max-w-lg w-full rounded-2xl overflow-hidden bg-card border border-border p-4 shadow-float">
            <button
              onClick={() => setPreviewImage(null)}
              className="absolute top-6 right-6 size-8 rounded-full bg-black/60 text-white flex items-center justify-center hover:bg-black"
            >
              <X className="size-4" />
            </button>
            <h4 className="text-sm font-bold mb-3">Foto Biometrik: {previewImage.name}</h4>
            <div className="aspect-4/3 rounded-xl overflow-hidden border border-border bg-black">
              <img
                src={previewImage.url}
                alt={previewImage.name}
                className="size-full object-cover"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
