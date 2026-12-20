// Former inline <script>s from index.html, moved here so the CSP can drop 'unsafe-inline' for
// scripts. Runs before backgrounds.js; neither class depends on it.
document.documentElement.classList.add("m-enter");
setTimeout(() => document.documentElement.classList.add("m-enter-done"), 700);
document.documentElement.classList.add("mo-js");
setTimeout(() => document.documentElement.classList.add("mo-safe"), 2500);
