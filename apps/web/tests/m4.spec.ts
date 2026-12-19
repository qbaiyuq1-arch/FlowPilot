import { test, expect, type Page } from "@playwright/test";
const btn = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const nameInput = (p: Page) => p.getByLabel("工作流名称");
const nodes = (p: Page) => p.locator(".react-flow__node");
async function sample(p: Page, name: string) {
  await p.goto("/");
  await btn(p, "模板库").click();
  await p.locator(".cards button").filter({ hasText: name }).click();
  await expect(nameInput(p)).toHaveValue(name);
}
async function remove(p: Page) {
  await btn(p, "工作流列表").click();
  p.once("dialog", (d) => d.accept());
  await btn(p, "删除当前工作流").click();
  await expect(nameInput(p)).toBeVisible();
}
test("template download and import create an isolated runnable workflow", async ({
  page: p,
}) => {
  await sample(p, "订单数据提取");
  await nameInput(p).fill("模板原件");
  const saved = p.waitForResponse((r) => r.request().method() === "PUT");
  await nameInput(p).press("Control+s");
  expect((await saved).ok()).toBeTruthy();
  await btn(p, "模板库").click();
  const file = p.waitForEvent("download");
  await btn(p, "导出当前草稿").click();
  const path = await (await file).path();
  await p.route(
    "**/api/workflows/import",
    (route) => route.fulfill({ status: 422, json: { detail: "模拟失败" } }),
    { times: 1 },
  );
  await p.getByLabel("选择模板文件").setInputFiles(path);
  await expect(p.getByRole("alert")).toContainText("模拟失败");
  await btn(p, "模板库").click();
  const response = p.waitForResponse((r) =>
    r.url().endsWith("/workflows/import"),
  );
  await p.getByLabel("选择模板文件").setInputFiles(path);
  expect((await response).status()).toBe(201);
  await expect(nameInput(p)).toHaveValue("模板原件");
  await expect(btn(p, "撤销")).toBeDisabled();
  await nameInput(p).fill("副本");
  await btn(p, "运行工作流").click();
  await expect(p.getByTestId("result")).toHaveText("128");
  await remove(p);
  await expect(nameInput(p)).toHaveValue("模板原件");
  await remove(p);
});
test("layout, undo and redo preserve IF and merge ports and the result", async ({
  page: p,
}) => {
  await sample(p, "订单条件分流");
  const branch = p.locator('[data-id="high"].react-flow__node');
  await expect(branch).toBeVisible();
  const position = () =>
    branch.evaluate((n) => (n as HTMLElement).style.transform);
  const old = await position();
  await btn(p, "自动布局").click();
  await expect.poll(position).not.toBe(old);
  const arranged = await position();
  await p.keyboard.press("Control+z");
  await expect.poll(position).toBe(old);
  await p.keyboard.press("Control+Shift+z");
  await expect.poll(position).toBe(arranged);
  await expect(p.getByText("已保存", { exact: true })).toBeVisible();
  await p.reload();
  await expect.poll(position).toBe(arranged);
  await expect(p.locator(".react-flow__edge")).toHaveCount(7);
  await p.keyboard.press("Control+Enter");
  await expect(p.getByTestId("result")).toContainText("大额订单");
  await remove(p);
});
test("restore run and live snapshots without republishing; undo restoration", async ({
  page: p,
}) => {
  await sample(p, "自动化通知");
  await btn(p, "运行工作流").click();
  await expect(p.getByTestId("result")).toContainText("来自 FlowPilot");
  const template = nodes(p).filter({ hasText: "文本模板" });
  await template.click();
  await p.getByLabel("模板内容").fill("新内容");
  await btn(p, "自动化发布").click();
  await p.getByLabel("本机 Webhook").check();
  await btn(p, "发布并启用").click();
  await expect(p.getByText("生效版本 v2")).toBeVisible();
  await btn(p, "关闭发布面板").click();
  await btn(p, "运行历史").click();
  p.once("dialog", (d) => d.accept());
  await btn(p, "恢复运行版本 v1").click();
  await expect(template).toContainText("收到通知");
  await btn(p, "撤销").click();
  await expect(template).toContainText("新内容");
  await btn(p, "重做").click();
  await expect(template).toContainText("收到通知");
  await expect(p.getByText("已保存", { exact: true })).toBeVisible();
  await p.reload();
  await expect(template).toContainText("收到通知");
  await btn(p, "自动化发布").click();
  await expect(p.getByText("生效版本 v2")).toBeVisible();
  p.once("dialog", (d) => d.accept());
  await btn(p, "恢复生效版").click();
  await expect(template).toContainText("新内容");
  await btn(p, "撤销").click();
  await expect(template).toContainText("收到通知");
  await expect(p.getByText("已保存", { exact: true })).toBeVisible();
  await p.reload();
  await expect(template).toContainText("收到通知");
  await remove(p);
});
test("one undo restores a deleted node and its edges; edits clear redo", async ({
  page: p,
}) => {
  await sample(p, "自动化通知");
  await nodes(p).filter({ hasText: "文本模板" }).click();
  await p.keyboard.press("Delete");
  await expect(nodes(p)).toHaveCount(2);
  await btn(p, "撤销").click();
  await expect(nodes(p)).toHaveCount(3);
  await expect(p.locator(".react-flow__edge")).toHaveCount(2);
  await nameInput(p).fill("不再重做");
  await expect(btn(p, "重做")).toBeDisabled();
  await remove(p);
});
test("theme persists, shortcuts respect typing, dialogs and narrow screens", async ({
  page: p,
}) => {
  await sample(p, "自动化通知");
  let runs = 0;
  p.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/runs")) runs++;
  });
  await btn(p, "切换浅色主题").click();
  await p.reload();
  await expect(p.locator(".react-flow.light")).toBeVisible();
  await nameInput(p).press("Control+Enter");
  await nameInput(p).press("a");
  await expect(p.locator(".library")).toHaveCount(0);
  await btn(p, "快捷键").click();
  await p.keyboard.press("Control+Enter");
  await expect(p.getByText("编辑器快捷键")).toBeVisible();
  await p.keyboard.press("Escape");
  await expect(p.getByRole("dialog")).toHaveCount(0);
  expect(runs).toBe(0);
  await p.setViewportSize({ width: 390, height: 800 });
  await expect(btn(p, "运行工作流")).toBeInViewport();
  await expect(btn(p, "自动布局")).toBeInViewport();
  await btn(p, "切换深色主题").click();
  await expect(p.locator(".react-flow.dark")).toBeVisible();
  await remove(p);
});
