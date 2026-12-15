import { definePrimitive as sdkDefinePrimitive } from "@ui-sdk/core"

/**
 * Defines a headless primitive from `@ui-sdk/core`: its options, state, api and slots,
 * without markup.
 *
 * Pass the result to `createParts` for its parts, and to `makePrimitive` or `localPrimitive`
 * for a handle that draws them. The SDK's `definePrimitive` documents the definition, and
 * `node_modules/@ui-sdk/core/docs/core.md` walks through one.
 *
 * @since 0.1.0
 * @category Parts
 */
export const definePrimitive: typeof sdkDefinePrimitive = sdkDefinePrimitive
export {
  createParts,
  heading,
  makePrimitive,
  partEl,
  readPartState,
  resolvePart,
  whenPart,
  type HtmlTag,
  type OptionalPartFn,
  type PartCallOptions,
  type PartsMap,
  type PrimitiveHandle,
  type PrimitiveInit,
  type RequiredPartFn,
  type SlotSpec,
} from "./primitive"

export { Accordion, type AccordionHandle, type AccordionOptions } from "./components/accordion"
export { AlertDialog, type AlertDialogHandle, type AlertDialogOptions } from "./components/alert-dialog"
export { Autocomplete, type AutocompleteHandle, type AutocompleteOptions } from "./components/autocomplete"
export { Avatar, type AvatarHandle, type AvatarOptions } from "./components/avatar"
export { Button, type ButtonHandle, type ButtonOptions } from "./components/button"
export { Calendar, type CalendarHandle, type CalendarOptions } from "./components/calendar"
export { Carousel, type CarouselHandle, type CarouselOptions } from "./components/carousel"
export {
  Checkbox,
  CheckboxGroup,
  type CheckboxGroupHandle,
  type CheckboxGroupOptions,
  type CheckboxHandle,
  type CheckboxInit,
  type CheckboxOptions,
} from "./components/checkbox"
export { Collapsible, type CollapsibleHandle, type CollapsibleOptions } from "./components/collapsible"
export { ColorPicker, type ColorPickerHandle, type ColorPickerOptions } from "./components/color-picker"
export { Combobox, type ComboboxHandle, type ComboboxOptions } from "./components/combobox"
export { Command, type CommandHandle, type CommandOptions } from "./components/command"
export { DateInput, type DateInputHandle, type DateInputOptions, type SegmentOptions } from "./components/date-input"
export { DatePicker, type DatePickerHandle, type DatePickerOptions } from "./components/date-picker"
export { Dialog, type DialogHandle, type DialogOptions } from "./components/dialog"
export { Drawer, type DrawerHandle, type DrawerOptions } from "./components/drawer"
export {
  Field,
  FieldGroup,
  FieldSet,
  type FieldGroupHandle,
  type FieldHandle,
  type FieldOptions,
  type FieldSetHandle,
  type FieldSetOptions,
} from "./components/field"
export { FileInput, type FileInputHandle, type FileInputOptions } from "./components/file-input"
export { HoverCard, type HoverCardHandle, type HoverCardOptions } from "./components/hover-card"
export { ImageCropper, type ImageCropperHandle, type ImageCropperOptions } from "./components/image-cropper"
export {
  Input,
  InputGroup,
  Textarea,
  type InputGroupHandle,
  type InputGroupOptions,
  type InputHandle,
  type InputOptions,
  type TextareaHandle,
  type TextareaOptions,
} from "./components/input"
export { Label, type LabelHandle, type LabelOptions } from "./components/label"
export { Listbox, type ListboxHandle, type ListboxOptions } from "./components/listbox"
export { Menu, type MenuHandle, type MenuInit, type MenuOptions } from "./components/menu"
export { Menubar, type MenubarHandle, type MenubarOptions } from "./components/menubar"
export { Meter, type MeterHandle, type MeterOptions } from "./components/meter"
export { NavigationMenu, type NavigationMenuHandle, type NavigationMenuOptions } from "./components/navigation-menu"
export { NumberInput, type NumberInputHandle, type NumberInputOptions } from "./components/number-input"
export { OtpInput, type OtpInputHandle } from "./components/otp-input"
export { Pagination, type PaginationHandle, type PaginationOptions } from "./components/pagination"
export { PasswordInput, type PasswordInputHandle, type PasswordInputOptions } from "./components/password-input"
export { Popover, type PopoverHandle, type PopoverOptions } from "./components/popover"
export { Progress, type ProgressHandle, type ProgressOptions } from "./components/progress"
export { RadioGroup, type RadioGroupHandle, type RadioGroupInit, type RadioGroupOptions } from "./components/radio"
export { Rating, type RatingHandle, type RatingOptions } from "./components/rating"
export { Resizable, type ResizableHandle, type ResizableOptions } from "./components/resizable"
export { ScrollArea, type ScrollAreaHandle, type ScrollAreaOptions } from "./components/scroll-area"
export {
  SegmentedControl,
  type SegmentedControlHandle,
  type SegmentedControlOptions,
} from "./components/segmented-control"
export { Select, type SelectHandle, type SelectOptions } from "./components/select"
export { Separator, type SeparatorHandle, type SeparatorOptions } from "./components/separator"
export { Slider, type SliderHandle, type SliderOptions, type SliderThumbOptions } from "./components/slider"
export { Switch, type SwitchHandle, type SwitchOptions } from "./components/switch"
export { Tabs, type TabsHandle, type TabsOptions } from "./components/tabs"
export { TimeInput, type TimeInputHandle, type TimeInputOptions } from "./components/time-input"
export { Timeline, type TimelineHandle, type TimelineOptions } from "./components/timeline"
export {
  Toast,
  type Toaster,
  type ToastHandle,
  type ToastMessageOptions,
  type ToastOptions,
  type Toasts,
  type ToastTrack,
} from "./components/toast"
export {
  Toggle,
  ToggleGroup,
  type ToggleGroupHandle,
  type ToggleGroupInit,
  type ToggleGroupOptions,
  type ToggleHandle,
  type ToggleInit,
  type ToggleOptions,
} from "./components/toggle"
export { TokenInput, type TokenInputHandle, type TokenInputOptions } from "./components/token-input"
export { Toolbar, type ToolbarHandle, type ToolbarOptions } from "./components/toolbar"
export { Tooltip, type TooltipHandle, type TooltipOptions } from "./components/tooltip"
export { Tree, type TreeHandle, type TreeOptions } from "./components/tree"
export { TriggerMenu, type TriggerMenuHandle, type TriggerMenuOptions } from "./components/trigger-menu"
export { Waterfall, type WaterfallHandle, type WaterfallOptions } from "./components/waterfall"
