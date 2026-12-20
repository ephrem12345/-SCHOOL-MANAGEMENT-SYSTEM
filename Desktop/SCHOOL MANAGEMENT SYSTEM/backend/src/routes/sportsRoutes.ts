/**
 * Sports & Physical Education Portal API
 * Phase 4: Teams, fixtures, match results, player stats, season reports
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { DbClient } from '../db/connection.js';
import { createAuthMiddleware } from '../middleware/authMiddleware.js';
import { appendAuditLog } from '../services/auditService.js';

const teamSchema = z.object({
  name: z.string().trim().min(3).max(160),
  sportType: z.string().trim().min(3).max(80),
  gender: z.enum(['BOYS', 'GIRLS', 'MIXED']),
  coachId: z.string().uuid().optional().nullable(),
});

const memberSchema = z.object({
  studentId: z.string().uuid(),
  jerseyNumber: z.string().trim().max(10).optional().nullable(),
  positionRole: z.string().trim().max(60).optional().default('PLAYER'),
});

const fixtureSchema = z.object({
  sportType: z.string().trim().min(3).max(80),
  homeTeamId: z.string().uuid().optional().nullable(),
  awayTeamName: z.string().trim().min(2).max(160).optional().default(''),
  fixtureType: z.enum(['INTER_SCHOOL', 'INTER_HOUSE', 'FRIENDLY', 'LEAGUE', 'TOURNAMENT']).default('INTER_SCHOOL'),
  matchDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  matchTime: z.string().trim().min(3).max(24).optional().default('10:00 EAT'),
  venue: z.string().trim().min(3).max(200).optional().default('School Grounds'),
  notes: z.string().trim().max(1000).optional().default(''),
});

const resultSchema = z.object({
  homeScore: z.number().int().min(0).max(99),
  awayScore: z.number().int().min(0).max(99),
  outcome: z.enum(['HOME_WIN', 'AWAY_WIN', 'DRAW', 'HOME_WALKOVER', 'AWAY_WALKOVER']),
  scorersJson: z.array(z.object({
    studentId: z.string().uuid().optional(),
    name: z.string().trim().min(1),
    team: z.string().trim().min(1),
    minute: z.number().int().min(0).max(300).optional(),
    type: z.enum(['GOAL', 'OWN_GOAL', 'PENALTY']).default('GOAL'),
  })).optional().default([]),
  matchReport: z.string().trim().max(2000).optional().default(''),
});

const playerStatSchema = z.object({
  studentId: z.string().uuid(),
  teamId: z.string().uuid(),
  goals: z.number().int().min(0).max(50).optional().default(0),
  assists: z.number().int().min(0).max(50).optional().default(0),
  yellowCards: z.number().int().min(0).max(5).optional().default(0),
  redCards: z.number().int().min(0).max(2).optional().default(0),
  minutesPlayed: z.number().int().min(0).max(300).optional().default(90),
  performanceNote: z.string().trim().max(500).optional().default(''),
});

export function createSportsRouter(dbProvider: () => Promise<DbClient>) {
  const router = Router();
  const { requireSession, requirePermission } = createAuthMiddleware(dbProvider);
  router.use(requireSession);

  // ── GET overview: teams + fixtures + recent results ──────────────────────
  router.get('/overview', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;

      const [teams, fixtures, teachers] = await Promise.all([
        db.query(
          `SELECT t.*,
                  ts.full_name AS coach_name,
                  (SELECT COUNT(*)::int FROM sports_team_members m WHERE m.team_id = t.id AND m.status = 'ACTIVE') AS member_count
           FROM sports_teams t
           LEFT JOIN teachers_staff ts ON ts.id = t.coach_id
           WHERE t.school_id = $1
           ORDER BY t.sport_type, t.name`,
          [schoolId]
        ),
        db.query(
          `SELECT f.*,
                  t.name AS home_team_name,
                  r.home_score, r.away_score, r.outcome
           FROM sports_fixtures f
           LEFT JOIN sports_teams t ON t.id = f.home_team_id
           LEFT JOIN sports_match_results r ON r.fixture_id = f.id
           WHERE f.school_id = $1
           ORDER BY f.match_date DESC
           LIMIT 60`,
          [schoolId]
        ),
        db.query(
          `SELECT id, full_name FROM teachers_staff
           WHERE school_id = $1 AND staff_category = 'TEACHER'
           ORDER BY full_name`,
          [schoolId]
        ),
      ]);

      res.json({ teams: teams.rows, fixtures: fixtures.rows, teachers: teachers.rows });
    } catch (err) {
      next(err);
    }
  });

  // ── GET team members ──────────────────────────────────────────────────────
  router.get('/teams/:id/members', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const rows = await db.query(
        `SELECT m.*, s.full_name AS student_name, s.student_code
         FROM sports_team_members m
         JOIN students s ON s.id = m.student_id
         WHERE m.team_id = $1
         ORDER BY m.jersey_number, s.full_name`,
        [req.params.id]
      );
      // Available students (not already in this team)
      const available = await db.query(
        `SELECT s.id, s.full_name, s.student_code
         FROM students s
         WHERE s.school_id = $1
           AND s.status = 'ACTIVE'
           AND s.id NOT IN (
             SELECT m2.student_id FROM sports_team_members m2 WHERE m2.team_id = $2 AND m2.status = 'ACTIVE'
           )
         ORDER BY s.full_name
         LIMIT 200`,
        [req.auth!.schoolId, req.params.id]
      );
      res.json({ members: rows.rows, availableStudents: available.rows });
    } catch (err) {
      next(err);
    }
  });

  // ── POST create team ──────────────────────────────────────────────────────
  router.post('/teams', requirePermission('clubs.manage'), async (req, res, next) => {
    try {
      const parsed = teamSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid team details', issues: parsed.error.issues });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const code = `SPT-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const created = await db.query(
        `INSERT INTO sports_teams (school_id, team_code, name, sport_type, gender, coach_id)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [req.auth!.schoolId, code, d.name, d.sportType, d.gender, d.coachId ?? null]
      );
      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId, actorId: req.auth!.userId,
        actorUsername: req.auth!.username, actorRole: req.auth!.roleCode,
        action: 'SPORTS_TEAM_CREATED', resourceType: 'sports_teams',
        resourceId: String(created.rows[0]!.id), outcome: 'SUCCESS',
        metadata: { name: d.name, sportType: d.sportType },
      });
      res.status(201).json({ team: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // ── POST add team member ──────────────────────────────────────────────────
  router.post('/teams/:id/members', requirePermission('clubs.manage'), async (req, res, next) => {
    try {
      const parsed = memberSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid team member data' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const teamCheck = await db.query(
        `SELECT id FROM sports_teams WHERE id = $1 AND school_id = $2`,
        [req.params.id, req.auth!.schoolId]
      );
      if (!teamCheck.rows[0]) {
        res.status(404).json({ error: 'Team not found' });
        return;
      }
      const created = await db.query(
        `INSERT INTO sports_team_members (team_id, student_id, jersey_number, position_role)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (team_id, student_id) DO UPDATE
           SET status = 'ACTIVE', jersey_number = EXCLUDED.jersey_number, position_role = EXCLUDED.position_role
         RETURNING *`,
        [req.params.id, d.studentId, d.jerseyNumber ?? null, d.positionRole]
      );
      res.status(201).json({ member: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // ── DELETE remove team member ─────────────────────────────────────────────
  router.delete('/teams/:id/members/:studentId', requirePermission('clubs.manage'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      await db.query(
        `UPDATE sports_team_members SET status = 'SUSPENDED' WHERE team_id = $1 AND student_id = $2`,
        [req.params.id, req.params.studentId]
      );
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // ── POST schedule fixture ─────────────────────────────────────────────────
  router.post('/fixtures', requirePermission('clubs.manage'), async (req, res, next) => {
    try {
      const parsed = fixtureSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid fixture details', issues: parsed.error.issues });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const code = `FIX-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const created = await db.query(
        `INSERT INTO sports_fixtures (
           school_id, fixture_code, sport_type, home_team_id, away_team_name,
           fixture_type, match_date, match_time, venue, notes, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7::date,$8,$9,$10,$11) RETURNING *`,
        [
          req.auth!.schoolId, code, d.sportType, d.homeTeamId ?? null, d.awayTeamName,
          d.fixtureType, d.matchDate, d.matchTime, d.venue, d.notes, req.auth!.userId,
        ]
      );
      res.status(201).json({ fixture: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // ── PATCH update fixture status ───────────────────────────────────────────
  router.patch('/fixtures/:id', requirePermission('clubs.manage'), async (req, res, next) => {
    try {
      const schema = z.object({ status: z.enum(['SCHEDULED', 'POSTPONED', 'COMPLETED', 'CANCELLED', 'ABANDONED']) });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid status value' });
        return;
      }
      const db = await dbProvider();
      const updated = await db.query(
        `UPDATE sports_fixtures SET status = $1
         WHERE id = $2 AND school_id = $3 RETURNING *`,
        [parsed.data.status, req.params.id, req.auth!.schoolId]
      );
      res.json({ fixture: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // ── POST record match result ──────────────────────────────────────────────
  router.post('/fixtures/:id/result', requirePermission('clubs.manage'), async (req, res, next) => {
    try {
      const parsed = resultSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid match result data', issues: parsed.error.issues });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();

      // Verify fixture belongs to this school
      const fix = await db.query(
        `SELECT id FROM sports_fixtures WHERE id = $1 AND school_id = $2`,
        [req.params.id, req.auth!.schoolId]
      );
      if (!fix.rows[0]) {
        res.status(404).json({ error: 'Fixture not found' });
        return;
      }

      const result = await db.withTransaction(async (tx) => {
        const r = await tx.query(
          `INSERT INTO sports_match_results (fixture_id, home_score, away_score, outcome, scorers_json, match_report, recorded_by)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
           ON CONFLICT (fixture_id) DO UPDATE
             SET home_score = EXCLUDED.home_score, away_score = EXCLUDED.away_score,
                 outcome = EXCLUDED.outcome, scorers_json = EXCLUDED.scorers_json,
                 match_report = EXCLUDED.match_report, recorded_by = EXCLUDED.recorded_by
           RETURNING *`,
          [req.params.id, d.homeScore, d.awayScore, d.outcome, JSON.stringify(d.scorersJson), d.matchReport, req.auth!.userId]
        );
        await tx.query(
          `UPDATE sports_fixtures SET status = 'COMPLETED' WHERE id = $1`,
          [req.params.id]
        );
        return r.rows[0];
      });

      res.status(201).json({ result });
    } catch (err) {
      next(err);
    }
  });

  // ── POST record player stats for a fixture ────────────────────────────────
  router.post('/fixtures/:id/stats', requirePermission('clubs.manage'), async (req, res, next) => {
    try {
      const schema = z.object({ stats: z.array(playerStatSchema).min(1).max(50) });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid player stats payload' });
        return;
      }
      const db = await dbProvider();
      const created: unknown[] = [];
      for (const s of parsed.data.stats) {
        const r = await db.query(
          `INSERT INTO sports_player_stats (fixture_id, student_id, team_id, goals, assists, yellow_cards, red_cards, minutes_played, performance_note)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (fixture_id, student_id) DO UPDATE
             SET goals = EXCLUDED.goals, assists = EXCLUDED.assists,
                 yellow_cards = EXCLUDED.yellow_cards, red_cards = EXCLUDED.red_cards,
                 minutes_played = EXCLUDED.minutes_played, performance_note = EXCLUDED.performance_note
           RETURNING *`,
          [req.params.id, s.studentId, s.teamId, s.goals, s.assists, s.yellowCards, s.redCards, s.minutesPlayed, s.performanceNote]
        );
        created.push(r.rows[0]);
      }
      res.status(201).json({ stats: created });
    } catch (err) {
      next(err);
    }
  });

  // ── GET season report for a team ──────────────────────────────────────────
  router.get('/teams/:id/report', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const teamCheck = await db.query(
        `SELECT t.*, ts.full_name AS coach_name FROM sports_teams t
         LEFT JOIN teachers_staff ts ON ts.id = t.coach_id
         WHERE t.id = $1 AND t.school_id = $2`,
        [req.params.id, req.auth!.schoolId]
      );
      if (!teamCheck.rows[0]) {
        res.status(404).json({ error: 'Team not found' });
        return;
      }
      const [fixtures, topScorers, members] = await Promise.all([
        db.query(
          `SELECT f.*, r.home_score, r.away_score, r.outcome
           FROM sports_fixtures f
           LEFT JOIN sports_match_results r ON r.fixture_id = f.id
           WHERE f.home_team_id = $1
           ORDER BY f.match_date DESC`,
          [req.params.id]
        ),
        db.query(
          `SELECT ps.*, s.full_name AS student_name, s.student_code
           FROM sports_player_stats ps
           JOIN students s ON s.id = ps.student_id
           WHERE ps.team_id = $1
           ORDER BY ps.goals DESC, ps.assists DESC
           LIMIT 10`,
          [req.params.id]
        ),
        db.query(
          `SELECT m.*, s.full_name AS student_name, s.student_code
           FROM sports_team_members m JOIN students s ON s.id = m.student_id
           WHERE m.team_id = $1 AND m.status = 'ACTIVE'
           ORDER BY m.jersey_number, s.full_name`,
          [req.params.id]
        ),
      ]);

      const played = fixtures.rows.filter((f) => f.outcome).length;
      const wins = fixtures.rows.filter((f) => f.outcome === 'HOME_WIN' || f.outcome === 'HOME_WALKOVER').length;
      const draws = fixtures.rows.filter((f) => f.outcome === 'DRAW').length;
      const losses = played - wins - draws;

      res.json({
        team: teamCheck.rows[0],
        summary: { played, wins, draws, losses },
        fixtures: fixtures.rows,
        topScorers: topScorers.rows,
        members: members.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
