const byId = id => document.getElementById(id);
const taskDialog = byId("task-dialog");
const permissionsDialog = byId("permissions-dialog");
const taskForm = byId("task-form");
const permissionsForm = byId("permissions-form");
const roster = byId("roster");
const tasksContainer = byId("tasks");
const expanded = new Set();
let data;
let lastSnapshot;
let selectedMember = "";
let permissionRows = [];
let taskEditingId;
let syncing = false;
let writing = false;
let feedbackTimer;

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

async function request(path, body) {
  const options = body === undefined ? {} : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
  const response = await fetch(path, { ...options, cache: "no-store" });
  const result = await response.json().catch(() => null);
  if (!response.ok || result === null) {
    const error = new Error(result?.error || "连接失败，请稍后重试。");
    error.status = response.status;
    throw error;
  }
  return result;
}

function canEditTasks() {
  return ["owner", "editor"].includes(data.user.role);
}

function tell(message) {
  const feedback = byId("feedback");
  feedback.textContent = message;
  feedback.hidden = false;
  clearTimeout(feedbackTimer);
  feedbackTimer = setTimeout(() => { feedback.hidden = true; }, 4300);
}

function renderRoster() {
  roster.replaceChildren();
  byId("member-count").textContent = `${data.members.length} 人`;
  byId("all-members").setAttribute("aria-pressed", String(!selectedMember));
  let previousGroup;
  let group;
  for (const member of data.members) {
    if (member.group !== previousGroup) {
      group = element("section");
      group.append(element("h3", "group-title", member.group));
      roster.append(group);
      previousGroup = member.group;
    }
    const button = element("button", "person");
    button.type = "button";
    button.dataset.member = member.id;
    button.setAttribute("aria-pressed", String(selectedMember === member.id));
    const avatar = element("span", "avatar", member.name[0]);
    avatar.setAttribute("aria-hidden", "true");
    button.append(avatar, element("span", "", member.name));
    if (member.role) button.append(element("small", "", member.role));
    group.append(button);
  }
}

function selectMember(id) {
  selectedMember = id === selectedMember ? "" : id;
  byId("all-members").setAttribute("aria-pressed", String(!selectedMember));
  for (const button of roster.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.member === selectedMember));
  }
  renderTasks();
}

function renderTask(task, checked) {
  const details = element("details", "task");
  details.dataset.task = task.id;
  details.open = expanded.has(task.id);
  const summary = element("summary");
  summary.append(element("span", "task-title", task.title));
  if (task.due) summary.append(element("span", "task-due", `截止 ${task.due}`));
  const complete = checked.size === data.members.length;
  summary.append(element("span", `task-state${complete ? " complete" : ""}`, `${checked.size}/${data.members.length} 完成`));
  details.append(summary);
  const body = element("div", "task-body");
  if (task.detail) body.append(element("p", "task-detail", task.detail));
  if (task.attachments?.length) {
    const attachments = element("ul", "task-attachments");
    for (const file of task.attachments) {
      const url = "/api/attachment?id=" + encodeURIComponent(file.id);
      const link = element("a", "", file.filename);
      link.href = "/attachment-preview.html?id=" + encodeURIComponent(file.id);
      const item = element("li");
      if (/\.(?:jpe?g|png)$/i.test(file.filename)) {
        const image = element("img", "task-image");
        image.src = url + "&view=1";
        image.loading = "lazy";
        image.alt = file.filename.replace(/\.[^.]+$/, "");
        link.append(image);
      }
      item.append(link);
      attachments.append(item);
    }
    body.append(attachments);
  }
  const controls = element("div", "task-controls");
  controls.append(element("strong", "", "成员进度"));
  if (canEditTasks()) {
    const edit = element("button", "", "编辑任务");
    edit.type = "button";
    edit.addEventListener("click", () => openTaskEditor(task));
    controls.append(edit);
  }
  const checklist = element("div", "checklist");
  for (const member of data.members) {
    const label = element("label", "checkmark" + (selectedMember === member.id ? " selected" : ""));
    const input = element("input");
    input.type = "checkbox";
    input.checked = checked.has(member.id);
    input.disabled = !canEditTasks() && data.user.memberId !== member.id;
    input.dataset.member = member.id;
    input.setAttribute("aria-label", `${member.name}：${task.title}已完成`);
    input.addEventListener("change", () => mark(task.id, member.id, input));
    label.append(input, element("span", "", member.name));
    checklist.append(label);
  }
  body.append(controls, checklist);
  details.append(body);
  return details;
}

function renderTasks() {
  if (!data) return;
  for (const details of tasksContainer.querySelectorAll("details")) {
    if (details.open) expanded.add(details.dataset.task);
    else expanded.delete(details.dataset.task);
  }
  const focused = document.activeElement;
  const focusMember = focused?.dataset.member;
  const focusTask = focusMember && focused.closest("details")?.dataset.task;
  const statuses = new Map(data.tasks.map(task => [task.id, new Set()]));
  for (const row of data.completions) statuses.get(row.task_id)?.add(row.member_id);
  const allDone = data.tasks.filter(task => statuses.get(task.id).size === data.members.length).length;
  byId("task-total").textContent = data.tasks.length;
  byId("team-total").textContent = data.members.length;
  byId("done-total").textContent = `${data.completions.length} / ${data.tasks.length * data.members.length}`;
  byId("all-done-total").textContent = allDone;

  const member = data.members.find(person => person.id === selectedMember);
  byId("view-caption").textContent = member ? `正在查看 ${member.name} 的进度` : "全队材料清单";
  const search = byId("search").value.trim().toLowerCase();
  const filter = byId("status-filter").value;
  const visible = data.tasks.filter(task => {
    const checked = statuses.get(task.id);
    const done = member ? checked.has(member.id) : checked.size === data.members.length;
    return (task.title + " " + task.detail).toLowerCase().includes(search) &&
      (filter === "all" || done === (filter === "done"));
  });
  tasksContainer.replaceChildren(...visible.map(task => renderTask(task, statuses.get(task.id))));
  if (!visible.length) tasksContainer.append(element("p", "empty", "没有符合条件的任务。"));
  if (focusTask) {
    const replacement = tasksContainer.querySelector(`[data-task="${CSS.escape(focusTask)}"] input[data-member="${CSS.escape(focusMember)}"]`);
    replacement?.focus({ preventScroll: true });
  }
}

async function sync(force = false) {
  if (syncing || (writing && !force)) return;
  syncing = true;
  try {
    const result = await request("/api/board");
    if (writing && !force) return;
    const snapshot = JSON.stringify(result);
    if (snapshot !== lastSnapshot) {
      if (!data && result.tasks.length) expanded.add(result.tasks[0].id);
      const rosterChanged = !data || JSON.stringify(data.members) !== JSON.stringify(result.members);
      data = result;
      lastSnapshot = snapshot;
      if (rosterChanged) renderRoster();
      renderTasks();
    }
    byId("board").hidden = false;
    byId("logout").hidden = false;
    byId("status-panel").hidden = true;
    byId("add-task").hidden = !canEditTasks();
    byId("permissions-button").hidden = data.user.role !== "owner";
    byId("connection").textContent = "已连接 · 自动同步";
  } catch (error) {
    byId("connection").textContent = "同步暂不可用";
    if (!data || [401, 403].includes(error.status)) {
      data = undefined;
      lastSnapshot = "";
      roster.replaceChildren();
      tasksContainer.replaceChildren();
      selectedMember = "";
      expanded.clear();
      byId("member-count").textContent = "";
      byId("logout").hidden = true;
      byId("board").hidden = true;
      byId("add-task").hidden = true;
      byId("permissions-button").hidden = true;
      const notice = byId("status-panel");
      notice.hidden = false;
      notice.replaceChildren(document.createTextNode(error.message));
      if (error.status === 401) {
        const signIn = element("button", "primary", "登录 TanVita");
        signIn.type = "button";
        signIn.addEventListener("click", () => byId("login-dialog").showModal());
        notice.append(signIn);
      } else if (error.status !== 403) {
        const retry = element("button", "", "重试");
        retry.addEventListener("click", () => sync());
        notice.append(retry);
      }
    }
  } finally {
    syncing = false;
  }
}

async function mark(taskId, memberId, input) {
  const done = input.checked;
  if (writing) {
    input.checked = !done;
    return;
  }
  writing = true;
  input.disabled = true;
  try {
    await request("/api/completion", { taskId, memberId, done });
    const index = data.completions.findIndex(row => row.task_id === taskId && row.member_id === memberId);
    if (done && index < 0) data.completions.push({ task_id: taskId, member_id: memberId });
    if (!done && index >= 0) data.completions.splice(index, 1);
    lastSnapshot = undefined;
    input.disabled = false;
    renderTasks();
    tell(done ? "已保存完成状态" : "已取消完成状态");
  } catch (error) {
    input.checked = !done;
    tell(error.message);
  } finally {
    writing = false;
    input.disabled = false;
    await sync();
  }
}

function formError(form, message) {
  const error = form.querySelector(".form-error");
  error.hidden = !message;
  error.textContent = message;
}

function openTaskEditor(task) {
  taskEditingId = task?.id;
  byId("attachment-tools").hidden = !taskEditingId;
  byId("attachment-file").value = "";
  byId("task-dialog-title").textContent = task ? "编辑任务" : "新建任务";
  for (const field of ["title", "detail", "due"]) taskForm.elements[field].value = task?.[field] ?? "";
  formError(taskForm, "");
  taskDialog.showModal();
}

function populatePermission() {
  const { memberId, email, role } = permissionsForm.elements;
  const row = permissionRows.find(item => item.member_id === memberId.value);
  role.value = row?.role || "none";
  email.value = row?.email || "";
  permissionsForm.elements.password.value = "";
  setEmailRequirement();
  formError(permissionsForm, "");
}

function setEmailRequirement() {
  const { email, role } = permissionsForm.elements;
  email.disabled = role.value === "none";
  permissionsForm.elements.password.disabled = email.disabled;
  email.required = !email.disabled;
}

async function submit(form, path, body, onSave) {
  if (writing) return;
  writing = true;
  const submitButton = form.querySelector("[type='submit']");
  submitButton.disabled = true;
  formError(form, "");
  try {
    const result = await request(path, body);
    onSave(result);
  } catch (error) {
    formError(form, error.message);
  } finally {
    submitButton.disabled = false;
    writing = false;
    await sync();
  }
}

byId("all-members").addEventListener("click", () => selectMember(""));
roster.addEventListener("click", event => {
  const button = event.target.closest("button[data-member]");
  if (button) selectMember(button.dataset.member);
});
byId("search").addEventListener("input", renderTasks);
byId("status-filter").addEventListener("change", renderTasks);
byId("add-task").addEventListener("click", () => openTaskEditor());
byId("permissions-button").addEventListener("click", async () => {
  try {
    permissionRows = await request("/api/permissions");
    permissionsForm.elements.memberId.replaceChildren(...data.members.map(member => {
      const option = element("option", "", member.name);
      option.value = member.id;
      return option;
    }));
    populatePermission();
    permissionsDialog.showModal();
  } catch (error) {
    tell(error.message);
  }
});
byId("upload-attachment").addEventListener("click", async () => {
  const files = Array.from(byId("attachment-file").files);
  if (!taskEditingId || writing) return;
  if (!files.length) {
    formError(taskForm, "请先选择要上传的附件。");
    return;
  }
  const button = byId("upload-attachment");
  const formats = {
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png",
  };
  writing = true;
  button.disabled = true;
  formError(taskForm, "");
  try {
    for (const file of files) {
      const params = new URLSearchParams({ task: taskEditingId, name: file.name });
      const kind = file.name.split(".").at(-1).toLowerCase();
      const response = await fetch("/api/attachment?" + params, {
        method: "POST",
        headers: { "Content-Type": formats[kind] ?? "application/octet-stream" },
        body: file,
      });
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        throw new Error(file.name + "：" + (error?.error || "附件上传失败。"));
      }
    }
    taskDialog.close();
    tell("附件已上传");
  } catch (error) {
    formError(taskForm, error.message);
  } finally {
    writing = false;
    button.disabled = false;
    await sync();
  }
});
taskForm.addEventListener("submit", event => {
  event.preventDefault();
  const body = Object.fromEntries(new FormData(taskForm));
  if (taskEditingId) body.id = taskEditingId;
  void submit(taskForm, "/api/task", body, () => {
    taskDialog.close();
    tell("任务已保存");
  });
});
permissionsForm.elements.memberId.addEventListener("change", populatePermission);
permissionsForm.elements.role.addEventListener("change", setEmailRequirement);
permissionsForm.addEventListener("submit", event => {
  event.preventDefault();
  void submit(permissionsForm, "/api/permissions", Object.fromEntries(new FormData(permissionsForm)), () => {
    permissionsDialog.close();
    tell("权限已保存");
  });
});
for (const dialog of [permissionsDialog, taskDialog, byId("login-dialog")]) {
  dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) void sync(); });
setInterval(() => { if (!document.hidden) void sync(); }, 8000);
void sync();

const loginForm = byId("login-form");
loginForm.addEventListener("submit", event => {
  event.preventDefault();
  void submit(loginForm, "/api/login", Object.fromEntries(new FormData(loginForm)), () => {
    loginForm.reset();
    byId("login-dialog").close();
  });
});
byId("logout").addEventListener("click", async () => {
  try {
    await request("/api/logout", {});
    window.location.reload();
  } catch (error) {
    tell(error.message);
  }
});
