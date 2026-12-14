import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import App from "./App";

test("renders the Reliance Electronics logo in the header and footer", () => {
  render(
    <MemoryRouter>
      <App />
    </MemoryRouter>
  );

  expect(
    screen.getAllByRole("img", { name: "Reliance Electronics" })
  ).toHaveLength(2);
});

test("renders all client logos featured on the original website", () => {
  render(
    <MemoryRouter>
      <App />
    </MemoryRouter>
  );

  expect(
    screen.getByRole("heading", { name: /trusted across industries and institutions/i })
  ).toBeInTheDocument();
  expect(
    screen.getAllByRole("img", { name: /client logo$/i })
  ).toHaveLength(16);
});
