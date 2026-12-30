DO $$
BEGIN
  RAISE EXCEPTION 'forward_only: retain actor identity columns, reservation index, grants and personal task policies on application rollback';
END $$;
