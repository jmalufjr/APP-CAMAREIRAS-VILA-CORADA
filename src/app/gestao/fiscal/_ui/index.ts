/**
 * Kit visual da área fiscal. Importe sempre daqui: import { FiscalPage, Section, ... } from "../_ui" (ou "./_ui").
 * Peças sem estado e sem servidor: servem em página (server component) e dentro de componente cliente.
 * As cores vêm dos tokens --f-* de ../fiscal.module.css; FiscalPage é quem os liga (ver fiscal-kit.module.css).
 */
export { FiscalPage, Section, Card, Stack, Footnote, FISCAL_TRAIL } from "./fiscal-page";
export type { FiscalPageProps, SectionProps, TrailItem } from "./fiscal-page";
export { SectionSwitcher } from "./section-switcher";
export { StatCard, StatGrid, LinkCard, LinkGrid } from "./stat-card";
export type { StatCardProps, LinkCardProps } from "./stat-card";
export { Toolbar, FilterBar, Field, Tabs } from "./bars";
export type { ToolbarProps, FilterBarProps, FieldProps, TabsProps, TabItem } from "./bars";
export { DataTable, DataRow, DataCell, Pagination } from "./data-table";
export type { DataTableProps, DataColumn, DataCellProps, PaginationProps } from "./data-table";
export { StatusPill } from "./status-pill";
export type { StatusPillProps } from "./status-pill";
export { ActionBar, Button, ButtonLink, IconButton, TextLink } from "./actions";
export type { ButtonProps, ButtonLinkProps, IconButtonProps, ButtonVariant, ButtonSize } from "./actions";
export { EmptyState, InlineNotice, Skeleton } from "./feedback";
export type { EmptyStateProps, InlineNoticeProps, SkeletonProps } from "./feedback";
export { KeyValueGrid, Disclosure } from "./key-value-grid";
export type { KeyValueGridProps, KeyValueItem, DisclosureProps } from "./key-value-grid";
export { Icon, ICON_NAMES } from "./icon";
export type { IconName } from "./icon";
export { kitTone } from "./tone";
export type { KitTone, AnyTone } from "./tone";
