import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// CyberPulse serves Jordanian universities (see src/assets/universities) —
// absolute activity/login/session timestamps are always shown in Jordan
// local time, regardless of the viewer's own device timezone, so a
// Student and Instructor looking at the same event see the same clock
// time. The backend always sends timestamps with an explicit UTC offset
// (see UTCDateTime in the backend's models.py); this is the one place
// that offset gets converted for display.
export const JORDAN_TIME_ZONE = "Asia/Amman"
