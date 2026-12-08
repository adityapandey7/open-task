import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import Home from "@/app/page";

it("renders the placeholder home page", () => {
  expect(renderToStaticMarkup(<Home />)).toContain("<h1>Open Task</h1>");
});
