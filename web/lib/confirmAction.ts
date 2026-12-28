// Native modal supplies focus trapping, Escape handling and background inertness.
export function confirmAction(title: string, description: string, action: string) {
  return new Promise<boolean>((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "decision-dialog";
    dialog.setAttribute("aria-labelledby", "decision-heading");
    dialog.setAttribute("aria-describedby", "decision-context");
    const heading = document.createElement("h2");
    heading.id = "decision-heading";
    heading.textContent = title;
    const detail = document.createElement("p");
    detail.id = "decision-context";
    detail.textContent = description;
    const actions = document.createElement("footer");
    const cancel = document.createElement("button");
    cancel.className = "ghost";
    cancel.textContent = "Cancel";
    cancel.autofocus = true;
    cancel.onclick = () => dialog.close("cancel");
    const proceed = document.createElement("button");
    proceed.className = "primary";
    proceed.textContent = action;
    proceed.dataset.testid = "confirm-action";
    proceed.onclick = () => dialog.close("confirm");
    actions.append(cancel, proceed);
    dialog.append(heading, detail, actions);
    dialog.onclose = () => {
      dialog.remove();
      resolve(dialog.returnValue === "confirm");
    };
    document.body.append(dialog);
    dialog.showModal();
  });
}
