import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "./button";
import { Menu, MenuItem } from "./menu";
import { Modal } from "./modal";

afterEach(cleanup);

describe("UI primitives", () => {
  it("button forwards clicks and respects disabled", () => {
    const onClick = vi.fn();
    render(<><Button onClick={onClick}>Kirim</Button><Button disabled onClick={onClick}>Mati</Button></>);
    fireEvent.click(screen.getByRole("button", { name: "Kirim" }));
    fireEvent.click(screen.getByRole("button", { name: "Mati" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("menu: opens, arrows move focus, Escape closes and is marked handled (no panel close behind it)", () => {
    const onSelect = vi.fn();
    render(
      <Menu trigger={({ toggle, ref, ...aria }) => <button ref={ref} onClick={toggle} {...aria}>Opsi</button>}>
        <MenuItem onSelect={onSelect}>Satu</MenuItem>
        <MenuItem onSelect={onSelect}>Dua</MenuItem>
      </Menu>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Opsi" }));
    expect(document.activeElement?.textContent).toBe("Satu");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toBe("Dua");
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => { document.activeElement!.dispatchEvent(escape); });
    expect(escape.defaultPrevented).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("nested dialogs: Escape closes only the top one", () => {
    const outer = vi.fn(); const inner = vi.fn();
    render(<Modal open onClose={outer} title="Luar"><Modal open onClose={inner} title="Dalam" /></Modal>);
    screen.getByRole("dialog", { name: "Dalam" }).querySelector("button")!.focus();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
  });
});
