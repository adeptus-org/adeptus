import {
  Menu,
  type MenubarHandle,
  type MenuHandle,
  RadioGroup,
  Toggle,
  ToggleGroup,
  type ToggleGroupHandle,
  type ToolbarHandle,
} from "../src/index"

// These calls are checked by tsc and never executed.
export function joinContracts(menu: MenuHandle, bar: MenubarHandle, toolbar: ToolbarHandle, group: ToggleGroupHandle) {
  Menu.local({ id: "sub", parent: menu })
  Menu.local({ id: "file", menubar: bar })
  // @ts-expect-error A submenu's parent is a menu, not a menubar.
  Menu.local({ id: "sub", parent: bar })
  Toggle.local({ id: "bold", toolbar })
  Toggle.local({ id: "left", value: "left", group })
  // @ts-expect-error A toggle's toolbar is a toolbar's handle.
  Toggle.local({ id: "bold", toolbar: group })
  ToggleGroup.local({ id: "align", toolbar })
  RadioGroup.local({ id: "size", toolbar })
  // @ts-expect-error A radio group's toolbar is a toolbar's handle.
  RadioGroup.local({ id: "size", toolbar: menu })
}
