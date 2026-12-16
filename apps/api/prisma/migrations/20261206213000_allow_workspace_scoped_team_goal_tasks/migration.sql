-- Allow tasks in a team workspace to link to goals and milestones that belong
-- to that same team workspace. The previous guard rejected every team goal link,
-- which contradicted the workspace-scoped Goal model and the OKR feature.
-- Keep strict same-workspace and scope checks at the database boundary.

CREATE OR REPLACE FUNCTION nexora_assert_task_workspace_links() RETURNS trigger AS $$
DECLARE
  target_workspace_type "WorkspaceType";
  linked_goal_workspace_id UUID;
  linked_goal_level "GoalLevel";
  linked_milestone_goal_id UUID;
  linked_milestone_workspace_id UUID;
  linked_milestone_goal_level "GoalLevel";
BEGIN
  SELECT "type" INTO target_workspace_type
  FROM "Workspace" WHERE "id" = NEW."workspaceId";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'task workspace does not exist' USING ERRCODE = '23514';
  END IF;

  IF NEW."goalId" IS NOT NULL THEN
    SELECT g."workspaceId", g."level"
      INTO linked_goal_workspace_id, linked_goal_level
    FROM "Goal" g WHERE g."id" = NEW."goalId";

    IF NOT FOUND OR linked_goal_workspace_id IS DISTINCT FROM NEW."workspaceId" THEN
      RAISE EXCEPTION 'task goal must belong to the same workspace' USING ERRCODE = '23514';
    END IF;
    IF target_workspace_type = 'personal' AND linked_goal_level <> 'personal' THEN
      RAISE EXCEPTION 'personal tasks can only reference personal goals' USING ERRCODE = '23514';
    END IF;
    IF target_workspace_type = 'team' AND linked_goal_level = 'personal' THEN
      RAISE EXCEPTION 'team tasks cannot reference personal goals' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW."milestoneId" IS NOT NULL THEN
    SELECT m."goalId", g."workspaceId", g."level"
      INTO linked_milestone_goal_id, linked_milestone_workspace_id, linked_milestone_goal_level
    FROM "Milestone" m
    JOIN "Goal" g ON g."id" = m."goalId"
    WHERE m."id" = NEW."milestoneId";

    IF NOT FOUND OR linked_milestone_workspace_id IS DISTINCT FROM NEW."workspaceId" THEN
      RAISE EXCEPTION 'task milestone must belong to the same workspace' USING ERRCODE = '23514';
    END IF;
    IF NEW."goalId" IS NULL OR NEW."goalId" IS DISTINCT FROM linked_milestone_goal_id THEN
      RAISE EXCEPTION 'task milestone must belong to its referenced goal' USING ERRCODE = '23514';
    END IF;
    IF target_workspace_type = 'personal' AND linked_milestone_goal_level <> 'personal' THEN
      RAISE EXCEPTION 'personal tasks can only reference milestones under personal goals' USING ERRCODE = '23514';
    END IF;
    IF target_workspace_type = 'team' AND linked_milestone_goal_level = 'personal' THEN
      RAISE EXCEPTION 'team tasks cannot reference milestones under personal goals' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW."projectId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "Project" p WHERE p."id" = NEW."projectId" AND p."workspaceId" = NEW."workspaceId"
  ) THEN
    RAISE EXCEPTION 'task project must belong to the same workspace' USING ERRCODE = '23514';
  END IF;
  IF NEW."parentTaskId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "Task" p WHERE p."id" = NEW."parentTaskId" AND p."workspaceId" = NEW."workspaceId"
  ) THEN
    RAISE EXCEPTION 'parent task must belong to the same workspace' USING ERRCODE = '23514';
  END IF;
  IF NEW."assigneeId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "WorkspaceMember" m WHERE m."workspaceId" = NEW."workspaceId" AND m."userId" = NEW."assigneeId"
  ) THEN
    RAISE EXCEPTION 'task assignee must be a workspace member' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
