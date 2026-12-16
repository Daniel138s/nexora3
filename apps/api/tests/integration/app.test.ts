import request from "supertest";
import { describe, expect, it } from "vitest";
import { API, app, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

describe("platform basics", () => {
  it("GET /health is public", async () => {
    const res = await request(app).get(`${API}/health`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it("GET /health/ready checks the database", async () => {
    const res = await request(app).get(`${API}/health/ready`);
    expect(res.status).toBe(200);
    expect(res.body.database).toBe("up");
  });

  it("unknown routes return the standard error shape", async () => {
    const res = await request(app).get(`${API}/nope`);
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
    expect(res.body.error.requestId).toBeTruthy();
    expect(res.headers["x-request-id"]).toBeTruthy();
  });

  it("malformed JSON is a 400, not a 500", async () => {
    const res = await request(app)
      .post(`${API}/auth/login`)
      .set("content-type", "application/json")
      .send("{not json");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_JSON");
  });

  it("oversized bodies are rejected", async () => {
    const res = await request(app)
      .post(`${API}/auth/login`)
      .send({ email: "a@b.co", password: "x".repeat(200_000) });
    expect(res.status).toBe(413);
  });

  it("sets security headers and hides the framework", async () => {
    const res = await request(app).get(`${API}/health`);
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("protected routes reject anonymous and forged requests", async () => {
    for (const path of ["/users/me", "/tasks", "/projects", "/goals", "/schedule/blocks", "/dashboard", "/ai/drafts"]) {
      const anonymous = await request(app).get(`${API}${path}`);
      expect(anonymous.status, path).toBe(401);
    }
    const forged = await request(app).get(`${API}/users/me`).set("Authorization", "Bearer abc.def.ghi");
    expect(forged.status).toBe(401);
  });
});
