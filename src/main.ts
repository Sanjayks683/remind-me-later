import "./styles.css";

const root = document.getElementById("app");
if (root) {
  const title = document.createElement("h1");
  title.style.fontFamily = "var(--font-sign)";
  title.style.color = "var(--sign-yellow)";
  title.style.margin = "2rem";
  title.textContent = "Remind Me Later";
  root.appendChild(title);
}
