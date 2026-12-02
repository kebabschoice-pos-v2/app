/**
 * Single source for pre-hydration UI scale bootstrap (zoom + --app-scale, no font-size shrink).
 */
export const UI_SCALE_BOOTSTRAP_INLINE =
  'var s=localStorage.getItem("kebabschoicepos_ui_scale");var z={"75":0.75,"80":0.8,"85":0.85,"90":0.9,"100":1};var valid=["75","80","85","90","100"];var coarse=window.matchMedia&&window.matchMedia("(pointer: coarse)").matches;var k=(s&&valid.indexOf(s)>=0)?s:(window.innerWidth<=1280||coarse?"80":"100");document.documentElement.style.setProperty("--app-scale",String(z[k]));document.documentElement.style.fontSize="16px";document.documentElement.dataset.uiScale=k;';
