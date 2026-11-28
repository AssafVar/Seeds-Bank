import { safeAppPath } from "./returnTo";

describe("safeAppPath", () => {
  it.each([
    ["/app", "/app"],
    ["/app/projects/5/fields", "/app/projects/5/fields"],
    ["/app/projects/5?x=1#h", "/app/projects/5?x=1#h"],
    [{ pathname: "/app/account", search: "?a=1", hash: "" }, "/app/account?a=1"],
  ])("accepts %j", (input, expected) => {
    expect(safeAppPath(input)).toBe(expected);
  });

  it.each([
    "//evil.com",
    "/\\evil.com",
    "/\t/evil.com",
    "https://evil.com",
    "https://evil.com/app",
    ["javascript", "alert(1)"].join(":"),
    "/application",
    "/projects/5",
    "/",
    "",
    null,
    undefined,
    42,
    {},
    { pathname: "//evil.com" },
  ])("rejects %j", (input) => {
    expect(safeAppPath(input)).toBeNull();
  });
});
