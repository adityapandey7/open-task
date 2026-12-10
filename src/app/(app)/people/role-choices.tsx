import type { TeamRole } from "@/lib/invite";
import { ROLE_LABELS } from "@/server/policy/areas";

const DESCRIPTIONS: Record<TeamRole, string> = {
  ADMIN: "Everything, including people and settings.",
  MANAGER:
    "Creates, assigns and approves work for their assigned clients. Can invite client users.",
  MEMBER: "Creates and updates their own tasks. Sees internal comments.",
  GUEST:
    "Only tasks assigned to them: updates status and dates. No internal comments.",
};

export function RoleChoices<Role extends TeamRole>({
  roles,
  value,
  disabled,
  onChange,
}: {
  roles: readonly Role[];
  value: Role;
  disabled: boolean;
  onChange: (role: Role) => void;
}) {
  return (
    <fieldset className="roles">
      <legend>Role</legend>
      {roles.map((role) => (
        <label
          className={role === value ? "choice on" : "choice"}
          key={role}
        >
          <input
            type="radio"
            name="role"
            value={role}
            checked={role === value}
            disabled={disabled}
            onChange={() => onChange(role)}
          />
          <span>
            <strong>{ROLE_LABELS[role]}</strong>
            <span>{DESCRIPTIONS[role]}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
