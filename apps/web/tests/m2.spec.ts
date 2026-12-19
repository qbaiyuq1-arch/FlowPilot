import { test, expect, type Page } from "@playwright/test";
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
async function create(page: Page, name: string) {
  await page.goto("/");
  await button(page, "工作流列表").click();
  await button(page, "新建示例：" + name).click();
  await expect(page.getByLabel("工作流名称")).toHaveValue(name);
}
async function remove(page: Page) {
  await button(page, "工作流列表").click();
  page.once("dialog", (dialog) => dialog.accept());
  await button(page, "删除当前工作流").click();
  await expect(page.getByLabel("工作流名称")).toBeVisible();
}
test("route on either port, reload and debug an isolated node", async ({
  page,
}) => {
  await create(page, "订单条件分流");
  await button(page, "运行工作流").click();
  await expect(page.getByTestId("result")).toContainText("大额订单：128");
  await button(page, "运行日志").click();
  await expect(
    page.locator(".logLine").filter({ hasText: "常规订单" }),
  ).toContainText("已跳过");
  await page
    .locator(".react-flow__node")
    .filter({ hasText: "条件判断" })
    .click();
  await page.getByLabel("比较值").fill("200");
  await button(page, "运行工作流").click();
  await expect(page.getByTestId("result")).toContainText("常规订单：128");
  await page.reload();
  await button(page, "最终输出").click();
  await expect(page.getByTestId("result")).toContainText("常规订单：128");
  await page
    .locator(".react-flow__node")
    .filter({ hasText: "常规订单" })
    .click();
  await button(page, "调试").click();
  await button(page, "单独执行").click();
  await expect(page.getByTestId("debug-output")).toContainText("常规订单：128");
  await remove(page);
});
test("cancel a running delay, then verify parallel output order", async ({
  page,
}) => {
  await create(page, "并行汇总");
  await button(page, "运行工作流").click();
  await expect(
    page.locator(".logLine").filter({ hasText: "延迟" }),
  ).toContainText("运行中");
  await button(page, "取消运行").click();
  await expect(page.locator(".meta")).toContainText("已取消");
  await button(page, "运行工作流").click();
  await expect(page.getByTestId("result")).toContainText(/慢分支.*快分支/s);
  await remove(page);
});
test("filter a real response and check the actual node input", async ({
  page,
}) => {
  await create(page, "订单商品筛选");
  await button(page, "运行工作流").click();
  await expect(page.getByTestId("result")).toContainText("手冲咖啡");
  await expect(page.getByTestId("result")).not.toContainText("拿铁");
  await page
    .locator(".react-flow__node")
    .filter({ hasText: "数据过滤" })
    .click();
  await button(page, "输入").click();
  await expect(page.locator("aside pre")).toContainText("拿铁");
  await remove(page);
});

test("build port-specific edges and preserve them across reload", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "工作流列表").click();
  await button(page, "空白工作流").click();
  await button(page, "添加手动触发").click();
  for (const name of ["设置变量", "条件判断", "合并数据", "结果输出"]) {
    await button(page, "添加节点").click();
    await page.locator(".library button").filter({ hasText: name }).click();
    if (name === "设置变量") await page.getByLabel("变量值").fill("128");
  }
  const nodes = page.locator(".react-flow__node");
  await expect(nodes).toHaveCount(5);
  await expect(page.getByText("已保存", { exact: true })).toBeVisible();
  async function wire(a: number, b: number, from = "out", to = "in") {
    await nodes
      .nth(a)
      .locator('[data-handleid="' + from + '"]')
      .dragTo(nodes.nth(b).locator('[data-handleid="' + to + '"]'));
  }
  await wire(0, 1);
  await wire(1, 2);
  await wire(2, 3, "true", "a");
  await wire(2, 3, "false", "b");
  await wire(3, 4);
  await expect(page.locator(".react-flow__edge")).toHaveCount(5);
  await expect(page.getByText("已保存", { exact: true })).toBeVisible();
  await page.reload();
  await button(page, "运行工作流").click();
  await expect(page.getByTestId("result")).toHaveText(/\[\s*128\s*\]/);
  await remove(page);
});
