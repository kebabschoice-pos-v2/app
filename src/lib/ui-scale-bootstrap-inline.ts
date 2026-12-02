/**
 * Single source for pre-hydration UI scale bootstrap (html root font-size, no CSS zoom).
 */
export const UI_SCALE_BOOTSTRAP_INLINE =
  'var s=localStorage.getItem("kebabschoicepos_ui_scale");var px={"70":11.2,"75":12,"80":12.8,"85":13.6,"90":14.4,"100":16};var valid=["70","75","80","85","90","100"];var coarse=window.matchMedia&&window.matchMedia("(pointer: coarse)").matches;var k=(s&&valid.indexOf(s)>=0)?s:(window.innerWidth<=1280||coarse?"80":"100");document.documentElement.style.fontSize=px[k]+"px";document.documentElement.dataset.uiScale=k;';
