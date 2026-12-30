export type ShiftId = 'morning' | 'evening'
export type StaffRole = 'admin' | 'superadmin'
export type Role = StaffRole | 'employee'

export interface Theme { brand: string; accent: string; morning: string; evening: string }

export interface Shift { id: ShiftId; name: string; start: number; end: number }

export interface Settings {
  /** The business name. Kept on the organization, not in the settings row. */
  restaurant: string
  logo: string | null
  theme: Theme
  shifts: Record<ShiftId, Shift>
  graceMinutes: number
  dayBasis: 'calendar' | 'thirty'
  lateRule: 'minute' | 'fixed' | 'count'
  lateFixedAmount: number
  lateCount: number
  lateCountDays: number
  deviceIp: string
  devicePort: string
}

export interface Schedule { from: string; shift: ShiftId; weeklyOff: number | null }

export interface EmployeeDto {
  id: string
  name: string
  role: string
  salary: number | null
  joined: string
  schedules: Schedule[]
  removed?: { lastDay: string; by: StaffRole }
}

export interface AuthUser {
  id: number
  email: string
  name: string
  role: Role
  employeeId: string | null
  mustChangePassword: boolean
  /** The business this person belongs to. The super admin belongs to none. */
  orgId: number | null
}
