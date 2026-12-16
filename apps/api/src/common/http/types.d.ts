declare global {
  namespace Express {
    interface Request {
      /** Set by the authenticate middleware on protected routes. */
      user?: { id: string };
      /** Authenticated member's selected workspace. Resolved from membership, never trusted from the header alone. */
      workspace?: {
        id: string;
        ownerId: string;
        type: "personal" | "team";
        role: "owner" | "admin" | "member" | "guest";
        name: string;
        timezone: string;
      };
    }
  }
}

export {};
