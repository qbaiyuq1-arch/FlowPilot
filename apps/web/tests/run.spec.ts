import { test, expect } from "@playwright/test";
test("create, execute, reload, diagnose and delete an isolated workflow", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  const events: string[] = [];
  page.on("websocket", (ws) =>
    ws.on("framereceived", (e) => events.push(String(e.payload))),
  );
  await page.goto("/");
  await btn("工作流列表").click();
  await btn("从示例新建").click();
  const name = "验收 " + Date.now();
  await page.getByLabel("工作流名称").fill(name);
  await btn("运行工作流").click();
  await expect(page.getByTestId("result")).toHaveText("128");
  expect(events.some((x) => x.includes("success"))).toBeTruthy();
  await page.reload();
  await expect(page.getByLabel("工作流名称")).toHaveValue(name);
  await btn("最终输出").click();
  await expect(page.getByTestId("result")).toHaveText("128");
  await page
    .locator(".react-flow__node")
    .filter({ hasText: "JSON 提取" })
    .click();
  await page.getByLabel("提取路径").fill("data.missing");
  await btn("运行工作流").click();
  await expect(
    page.getByText("找不到 JSON 路径：data.missing").first(),
  ).toBeVisible();
  await btn("工作流列表").click();
  page.once("dialog", (dialog) => dialog.accept());
  await btn("删除当前工作流").click();
  await expect(page.getByLabel("工作流名称")).not.toHaveValue(name);
  expect(errors).toEqual([]);
});

test("wire a blank canvas and close the page during execution", async ({
  page,
  context,
}) => {
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto("/");
  await btn("工作流列表").click();
  await btn("空白工作流").click();
  await btn("添加手动触发").click();
  for (const name of ["HTTP 请求", "JSON 提取", "结果输出"]) {
    await btn("添加节点").click();
    await page.locator(".library button").filter({ hasText: name }).click();
  }
  const nodes = page.locator(".react-flow__node");
  await expect(nodes).toHaveCount(4);
  await page.getByLabel("工作流名称").fill("手动连线验收");
  await expect(page.getByText("已保存", { exact: true })).toBeVisible();
  for (let i = 0; i < 3; i++) {
    const from = nodes.nth(i).locator(".source");
    const to = nodes.nth(i + 1).locator(".target");
    await from.dragTo(to);
    await expect(page.locator(".react-flow__edge")).toHaveCount(i + 1);
  }
  const accepted = page.waitForResponse(
    (r) => r.url().endsWith("/runs") && r.status() === 202,
  );
  await btn("运行工作流").click();
  await accepted;
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto("/");
  await expect(reopened.getByLabel("工作流名称")).toHaveValue("手动连线验收");
  await reopened.getByRole("button", { name: "最终输出" }).click();
  await expect(reopened.getByTestId("result")).toHaveText("128");
  await reopened.getByRole("button", { name: "工作流列表" }).click();
  reopened.once("dialog", (dialog) => dialog.accept());
  await reopened.getByRole("button", { name: "删除当前工作流" }).click();
  await expect(reopened.getByLabel("工作流名称")).not.toHaveValue(
    "手动连线验收",
  );
});
