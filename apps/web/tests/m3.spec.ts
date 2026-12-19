import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
const btn = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
async function create(p: Page, name: string) {
  await p.goto("/");
  await btn(p, "工作流列表").click();
  await btn(p, "新建示例：" + name).click();
  await expect(p.getByLabel("工作流名称")).toHaveValue(name);
}
async function cleanup(p: Page) {
  await btn(p, "工作流列表").click();
  p.once("dialog", (d) => d.accept());
  await btn(p, "删除当前工作流").click();
  await expect(p.getByLabel("工作流名称")).toBeVisible();
}
test("published hook stays on its snapshot after editing, rotates and disables", async ({
  page,
}) => {
  await create(page, "自动化通知");
  await btn(page, "运行工作流").click();
  await expect(page.getByTestId("result")).toContainText("来自 FlowPilot");
  const downloaded = page.waitForEvent("download");
  await page.getByRole("link", { name: "文件导出.txt" }).click();
  const file = await downloaded;
  expect(await readFile(await file.path(), "utf8")).toContain("来自 FlowPilot");
  await btn(page, "自动化发布").click();
  await page.getByLabel("定时运行").check();
  await page.getByLabel("Cron 表达式").fill("0 0 1 1 *");
  await page.getByLabel("本机 Webhook").check();
  await btn(page, "发布并启用").click();
  await expect(page.getByText("生效版本 v1")).toBeVisible();
  const token = await page.getByTestId("hook-token").innerText();
  const address = await page.locator(".trigger .hookurl").innerText();
  const hook = () =>
    page.request.post(address, {
      data: { text: "事件" },
      headers: { Authorization: "Bearer " + token },
    });
  await btn(page, "关闭发布面板").click();
  await page
    .locator(".react-flow__node")
    .filter({ hasText: "文本模板" })
    .click();
  await page.getByLabel("模板内容").fill("新草稿：{{ input.text }}");
  await expect(page.getByText("有未发布修改")).toBeVisible();
  await expect(page.getByText("已保存", { exact: true })).toBeVisible();
  const response = await hook();
  expect(response.status()).toBe(202);
  const rid = (await response.json()).id;
  await expect
    .poll(
      async () =>
        (await (await page.request.get("/api/runs/" + rid)).json()).status,
    )
    .toBe("success");
  await btn(page, "运行历史").click();
  await page
    .locator(".popup.history button")
    .filter({ hasText: "Webhook" })
    .first()
    .click();
  await btn(page, "最终输出").click();
  await expect(page.getByTestId("result")).toContainText("收到通知");
  await btn(page, "自动化发布").click();
  await page.getByLabel("更新时重置令牌").check();
  await btn(page, "更新发布版").click();
  await expect(page.getByTestId("hook-token")).toBeVisible();
  expect((await hook()).status()).toBe(401);
  page.once("dialog", (d) => d.accept());
  await btn(page, "停用发布").click();
  await expect(page.getByText("未启用", { exact: true })).toBeVisible();
  await btn(page, "关闭发布面板").click();
  await cleanup(page);
});
test("model connection persists by ID only and can be revoked", async ({
  page,
}) => {
  test.skip(!process.env.TEST_AI_BASE);
  await create(page, "AI 订单摘要");
  await page
    .locator(".react-flow__node")
    .filter({ hasText: "AI 文本生成" })
    .click();
  await btn(page, "添加连接").click();
  const name = "E2E-" + Date.now();
  await page.getByLabel("连接名称").fill(name);
  await page.getByLabel("API Key（可选）").fill("fixture-" + name);
  await btn(page, "保存连接").click();
  await expect(page.getByLabel("模型连接")).not.toHaveValue("");
  await page.getByLabel("模型名称").fill("fake-model");
  await expect(page.getByText("已保存", { exact: true })).toBeVisible();
  await page.reload();
  await page
    .locator(".react-flow__node")
    .filter({ hasText: "AI 文本生成" })
    .click();
  await expect(page.getByLabel("模型名称")).toHaveValue("fake-model");
  await expect(page.locator("aside")).not.toContainText("fixture-" + name);
  page.once("dialog", (d) => d.accept());
  await page.getByTitle("删除连接").click();
  await expect(page.getByLabel("模型连接")).toHaveValue("");
  await cleanup(page);
});
