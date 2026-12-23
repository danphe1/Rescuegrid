import { ApiError, serve } from "../_shared/http.ts";
import { db, deviceFrom, q, requireApproved, type Row } from "../_shared/db.ts";

Deno.serve(serve(10_000, async (ctx) => {
  const dev = await deviceFrom(ctx);
  requireApproved(dev);
  const team = dev.team_id && await q<Row | null>(db.from("rescue_teams").select("id,name,leader_device_id").eq("id", dev.team_id).maybeSingle());
  if (!team || team.leader_device_id !== dev.id) throw new ApiError(403, "not_leader", "Only the team leader can see the roster", { is_leader: false, members: [] });
  const members = await q<Row[]>(db.from("rescue_devices").select("id,rescuer_name,profile_photo_data_url")
    .eq("team_id", dev.team_id).eq("active", true).eq("approval_status", "approved").order("rescuer_name"));
  return {
    ok: true, is_leader: true, team: { id: team.id, name: team.name },
    members: members.map((m) => ({ id: m.id, name: m.rescuer_name, photo: m.profile_photo_data_url || null, is_self: m.id === dev.id })),
  };
}));
