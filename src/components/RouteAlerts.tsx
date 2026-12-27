import React from "react";
import { Box, Typography } from "@mui/material";
import ConstructionRounded from "@mui/icons-material/ConstructionRounded";
import BlockRounded from "@mui/icons-material/BlockRounded";
import TrafficRounded from "@mui/icons-material/TrafficRounded";
import CameraAltRounded from "@mui/icons-material/CameraAltRounded";
import WarningAmberRounded from "@mui/icons-material/WarningAmberRounded";
import CloudOffRounded from "@mui/icons-material/CloudOffRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import DriveButton from "./DriveButton";
import type { AlertKind, RouteAlert } from "../lib/routeAlerts";

const ICONS: Record<AlertKind, React.ElementType> = { closure: BlockRounded, incident: ConstructionRounded, camera: CameraAltRounded, hazard: WarningAmberRounded, delay: TrafficRounded, stale: CloudOffRounded };
const COLOURS = { error: "error.main", warning: "warning.main", info: "text.secondary" } as const;

/**
 * Compact route warnings: one line each, colour-coded. Which have been dismissed is kept by the app: this comes and goes with every turn.
 */
export default function RouteAlerts({ alerts, onDismiss }: { alerts: RouteAlert[]; onDismiss: (id: string) => void }) {
 if (!alerts.length) return null;
 return <Box role="alert" aria-label="Route warnings" sx={{ bgcolor: "background.paper", border: "1px solid", borderColor: "divider", borderRadius: 3, display: "flex", alignItems: "center", gap: 0.5, pl: 1.5, pr: 0.5, py: 0.5 }}>
  <Box sx={{ flex: 1, minWidth: 0, display: "grid" }}>
   {alerts.map(alert => {
    const Icon = ICONS[alert.kind];
    return <Box key={alert.id} sx={{ display: "flex", alignItems: "center", gap: 1, minHeight: 44, minWidth: 0 }}>
     <Icon aria-hidden sx={{ fontSize: 28, color: COLOURS[alert.severity], flexShrink: 0 }} />
     <Typography noWrap sx={{ fontSize: 22, fontWeight: 700, minWidth: 0 }}>{alert.title}</Typography>
     {alert.detail && <Typography noWrap sx={{ fontSize: 20, color: "text.secondary", flexShrink: 0, maxWidth: "45%" }}>{alert.detail}</Typography>}
    </Box>;
   })}
  </Box>
  <DriveButton color="inherit" aria-label="Dismiss route warnings" onClick={() => alerts.forEach(alert => onDismiss(alert.id))} sx={{ minWidth: 76, minHeight: 76, p: 0 }}><CloseRounded /></DriveButton>
 </Box>;
}
