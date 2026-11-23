/** Shared by the server layout and the client prefs store (plain module: no "use client"). */
export const PREFS_KEY = "viper:prefs:v1";

/** Inline <head> script: applies the saved theme before first paint (no light flash in dark mode). */
export const THEME_BOOT_SCRIPT = `try{var p=JSON.parse(localStorage.getItem("${PREFS_KEY}")||"{}");var r=document.documentElement;`
  + `if(p.theme==="dark")r.classList.add("dark");if(p.theme==="light")r.classList.add("light");}catch(e){}`;
