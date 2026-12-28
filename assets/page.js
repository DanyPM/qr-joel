const message = document.getElementById("message");
const button = document.getElementById("copy");
const status = document.getElementById("copy-status");

async function copyMessage() {
  try {
    await navigator.clipboard.writeText(message.textContent);
    return true;
  } catch {
    return false;
  }
}

async function copyAndReport(successText) {
  if (await copyMessage()) {
    status.textContent = successText;
    return;
  }
  getSelection().selectAllChildren(message);
  status.textContent = "Copie impossible : copiez le message sélectionné.";
}

if (message && button) {
  button.hidden = false;
  button.addEventListener("click", () => copyAndReport("Message copié."));

  for (const hint of document.querySelectorAll(".copy-hint"))
    hint.textContent = "le message sera copié";
  for (const link of document.querySelectorAll("a[data-copy]"))
    link.addEventListener("click", () =>
      copyAndReport("Message copié : collez-le dans la conversation."),
    );
}
