import type { DbExecutor } from '../db/connection.js';

export type CurriculumStreamCategory =
  | 'COMMON'
  | 'NATURAL_SCIENCE'
  | 'SOCIAL_SCIENCE'
  | 'GENERAL_SECONDARY';

export interface EthiopianGradeSpec {
  key: string;
  level: 9 | 10 | 11 | 12;
  name: string;
  stream: 'General' | 'Natural Science' | 'Social Science';
  sections: string[];
  targetPassRate: number;
  avgScore: number;
}

export interface EthiopianSubjectSpec {
  code: string;
  name: string;
  dept: 'ACADEMIC_AFFAIRS' | 'LABORATORY' | 'ICT';
  levels: readonly (9 | 10 | 11 | 12)[];
  streamCategory: CurriculumStreamCategory;
  periodsPerWeek: number;
  passRate: number;
  avgScore: number;
  caProgress: number;
}

const LETTERS_26 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const LETTERS_14 = LETTERS_26.slice(0, 14);
const LETTERS_10 = LETTERS_26.slice(0, 10);

/**
 * Complete 100-class structure across Ethiopian Secondary Grades 9–12:
 * - Grade 9 (General): 26 classes (9A–9Z)
 * - Grade 10 (General): 26 classes (10A–10Z)
 * - Grade 11 Natural Science: 14 classes (11N-A–11N-N)
 * - Grade 11 Social Science: 10 classes (11S-A–11S-J)
 * - Grade 12 Natural Science: 14 classes (12N-A–12N-N)
 * - Grade 12 Social Science: 10 classes (12S-A–12S-J)
 * Total = 100 classes.
 */
export const ETHIOPIAN_GRADE_SPECS: readonly EthiopianGradeSpec[] = [
  {
    key: '9-General',
    level: 9,
    name: 'Grade 9',
    stream: 'General',
    sections: LETTERS_26.map((l) => `9${l}`),
    targetPassRate: 88,
    avgScore: 76.4,
  },
  {
    key: '10-General',
    level: 10,
    name: 'Grade 10',
    stream: 'General',
    sections: LETTERS_26.map((l) => `10${l}`),
    targetPassRate: 89,
    avgScore: 78.2,
  },
  {
    key: '11-Natural Science',
    level: 11,
    name: 'Grade 11 Natural',
    stream: 'Natural Science',
    sections: LETTERS_14.map((l) => `11N-${l}`),
    targetPassRate: 90,
    avgScore: 80.5,
  },
  {
    key: '11-Social Science',
    level: 11,
    name: 'Grade 11 Social',
    stream: 'Social Science',
    sections: LETTERS_10.map((l) => `11S-${l}`),
    targetPassRate: 87,
    avgScore: 75.8,
  },
  {
    key: '12-Natural Science',
    level: 12,
    name: 'Grade 12 Natural',
    stream: 'Natural Science',
    sections: LETTERS_14.map((l) => `12N-${l}`),
    targetPassRate: 92,
    avgScore: 82.9,
  },
  {
    key: '12-Social Science',
    level: 12,
    name: 'Grade 12 Social',
    stream: 'Social Science',
    sections: LETTERS_10.map((l) => `12S-${l}`),
    targetPassRate: 88,
    avgScore: 77.1,
  },
];

export const CORE_PRIMARY_SECTION_NAMES: readonly string[] = [
  '9A', '9B', '9C', '9D',
  '10A', '10B', '10C', '10D',
  '11N-A', '11N-B',
  '11S-A', '11S-B',
  '12N-A', '12N-B',
  '12S-A', '12S-B',
];

/**
 * Authentic Ethiopian Ministry of Education (MoE) Secondary School Curriculum Subjects (Grades 9–12)
 * covering General Secondary, Natural Science, Social Science, Languages, Citizenship, ICT & Applied subjects.
 */
export const ETHIOPIAN_CURRICULUM_SUBJECTS: readonly EthiopianSubjectSpec[] = [
  { code: 'ENG',  name: 'English',                       dept: 'ACADEMIC_AFFAIRS', levels: [9, 10, 11, 12], streamCategory: 'COMMON',            periodsPerWeek: 5, passRate: 88.4, avgScore: 77.2, caProgress: 92 },
  { code: 'AMH',  name: 'Amharic',                       dept: 'ACADEMIC_AFFAIRS', levels: [9, 10, 11, 12], streamCategory: 'COMMON',            periodsPerWeek: 4, passRate: 94.1, avgScore: 83.6, caProgress: 95 },
  { code: 'ORO',  name: 'Afaan Oromo',                   dept: 'ACADEMIC_AFFAIRS', levels: [9, 10, 11, 12], streamCategory: 'COMMON',            periodsPerWeek: 3, passRate: 91.2, avgScore: 80.1, caProgress: 90 },
  { code: 'MATH', name: 'Mathematics',                   dept: 'ACADEMIC_AFFAIRS', levels: [9, 10, 11, 12], streamCategory: 'COMMON',            periodsPerWeek: 5, passRate: 79.8, avgScore: 71.4, caProgress: 89 },
  { code: 'PHYS', name: 'Physics',                       dept: 'LABORATORY',       levels: [9, 10, 11, 12], streamCategory: 'NATURAL_SCIENCE',   periodsPerWeek: 4, passRate: 81.2, avgScore: 73.1, caProgress: 86 },
  { code: 'CHEM', name: 'Chemistry',                     dept: 'LABORATORY',       levels: [9, 10, 11, 12], streamCategory: 'NATURAL_SCIENCE',   periodsPerWeek: 4, passRate: 84.5, avgScore: 75.8, caProgress: 90 },
  { code: 'BIO',  name: 'Biology',                       dept: 'LABORATORY',       levels: [9, 10, 11, 12], streamCategory: 'NATURAL_SCIENCE',   periodsPerWeek: 4, passRate: 89.3, avgScore: 79.4, caProgress: 93 },
  { code: 'GEO',  name: 'Geography',                     dept: 'ACADEMIC_AFFAIRS', levels: [9, 10, 11, 12], streamCategory: 'SOCIAL_SCIENCE',    periodsPerWeek: 4, passRate: 88.6, avgScore: 78.0, caProgress: 91 },
  { code: 'HIST', name: 'History',                       dept: 'ACADEMIC_AFFAIRS', levels: [9, 10, 11, 12], streamCategory: 'SOCIAL_SCIENCE',    periodsPerWeek: 4, passRate: 87.2, avgScore: 76.9, caProgress: 91 },
  { code: 'CIV',  name: 'Citizenship & Ethics',          dept: 'ACADEMIC_AFFAIRS', levels: [9, 10, 11, 12], streamCategory: 'COMMON',            periodsPerWeek: 3, passRate: 95.0, avgScore: 85.2, caProgress: 94 },
  { code: 'ECON', name: 'Economics',                     dept: 'ACADEMIC_AFFAIRS', levels: [9, 10, 11, 12], streamCategory: 'SOCIAL_SCIENCE',    periodsPerWeek: 4, passRate: 86.0, avgScore: 76.4, caProgress: 88 },
  { code: 'BUS',  name: 'General Business',              dept: 'ACADEMIC_AFFAIRS', levels: [9, 10, 11, 12], streamCategory: 'SOCIAL_SCIENCE',    periodsPerWeek: 3, passRate: 87.5, avgScore: 77.6, caProgress: 89 },
  { code: 'ICT',  name: 'Information Technology',        dept: 'ICT',              levels: [9, 10, 11, 12], streamCategory: 'COMMON',            periodsPerWeek: 3, passRate: 93.7, avgScore: 84.1, caProgress: 96 },
  { code: 'AGR',  name: 'Agriculture',                   dept: 'LABORATORY',       levels: [9, 10, 11, 12], streamCategory: 'NATURAL_SCIENCE',   periodsPerWeek: 3, passRate: 90.4, avgScore: 80.5, caProgress: 91 },
  { code: 'TD',   name: 'Technical Drawing',             dept: 'ICT',              levels: [11, 12],        streamCategory: 'NATURAL_SCIENCE',   periodsPerWeek: 3, passRate: 85.8, avgScore: 76.2, caProgress: 87 },
  { code: 'HPE',  name: 'Health & Physical Education',   dept: 'ACADEMIC_AFFAIRS', levels: [9, 10, 11, 12], streamCategory: 'COMMON',            periodsPerWeek: 2, passRate: 96.8, avgScore: 88.4, caProgress: 97 },
  { code: 'PVA',  name: 'Performing & Visual Arts',      dept: 'ACADEMIC_AFFAIRS', levels: [9, 10],         streamCategory: 'GENERAL_SECONDARY', periodsPerWeek: 2, passRate: 94.5, avgScore: 84.9, caProgress: 93 },
];

const SUBJECT_META_BY_CODE = new Map(
  ETHIOPIAN_CURRICULUM_SUBJECTS.map((s) => [s.code, s])
);

export function getSubjectCurriculumMetadata(code: string): {
  streamCategory: CurriculumStreamCategory;
  streamLabel: string;
  periodsPerWeek: number;
} {
  const spec = SUBJECT_META_BY_CODE.get(code.toUpperCase());
  const streamCategory = spec?.streamCategory ?? 'COMMON';
  const labelMap: Record<CurriculumStreamCategory, string> = {
    COMMON: 'Common Core (MoE)',
    NATURAL_SCIENCE: 'Natural Science Stream',
    SOCIAL_SCIENCE: 'Social Science Stream',
    GENERAL_SECONDARY: 'General Secondary (G9–G10)',
  };
  return {
    streamCategory,
    streamLabel: labelMap[streamCategory],
    periodsPerWeek: spec?.periodsPerWeek ?? 4,
  };
}

export function getApplicableSubjectsForGradeStream(level: number, stream: string): string[] {
  if (level <= 10) {
    return ['ENG', 'AMH', 'ORO', 'MATH', 'PHYS', 'CHEM', 'BIO', 'GEO', 'HIST', 'CIV', 'ECON', 'BUS', 'ICT', 'AGR', 'HPE', 'PVA'];
  }
  if (stream === 'Natural Science') {
    return ['ENG', 'AMH', 'ORO', 'MATH', 'PHYS', 'CHEM', 'BIO', 'ICT', 'CIV', 'AGR', 'TD', 'HPE'];
  }
  return ['ENG', 'AMH', 'ORO', 'MATH', 'GEO', 'HIST', 'ECON', 'BUS', 'ICT', 'CIV', 'HPE'];
}

/**
 * Ensures any school (fresh or existing live database) has the complete Ethiopian MoE curriculum subjects,
 * all 100 classes (sections across Grades 9–12), balanced homeroom teachers, and full teacher-subject-class
 * assignments without disturbing existing assignments or student counts.
 */
export async function ensureEthiopianCurriculumAnd100Classes(
  db: DbExecutor,
  schoolId: string
): Promise<void> {
  // 1. Lookup departments & teachers
  const [deptRes, teacherRes] = await Promise.all([
    db.query<{ id: string; code: string }>(
      `SELECT id, code FROM departments WHERE school_id = $1`,
      [schoolId]
    ),
    db.query<{ id: string; employee_code: string }>(
      `SELECT id, employee_code FROM teachers_staff
       WHERE school_id = $1 AND staff_category = 'TEACHER'
       ORDER BY employee_code ASC`,
      [schoolId]
    ),
  ]);
  const deptIds = new Map(deptRes.rows.map((d) => [d.code, d.id]));
  const teacherIds = teacherRes.rows.map((t) => t.id);
  const academicDeptId = deptIds.get('ACADEMIC_AFFAIRS') ?? deptRes.rows[0]?.id;
  if (!academicDeptId || teacherIds.length === 0) return;

  // 2. Ensure all 6 Ethiopian secondary grade levels/streams have accurate sections_count (summing to 100)
  const existingGradesRes = await db.query<{ id: string; level: number; stream: string }>(
    `SELECT id, level, stream FROM grades WHERE school_id = $1`,
    [schoolId]
  );
  const gradeIds = new Map(existingGradesRes.rows.map((g) => [`${g.level}-${g.stream}`, g.id]));

  for (const spec of ETHIOPIAN_GRADE_SPECS) {
    const existingId = gradeIds.get(spec.key);
    if (existingId) {
      await db.query(
        `UPDATE grades SET sections_count = $1 WHERE id = $2 AND sections_count <> $1`,
        [spec.sections.length, existingId]
      );
    } else {
      const ins = await db.query<{ id: string }>(
        `INSERT INTO grades (school_id, level, name, stream, sections_count, target_pass_rate, avg_score)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (school_id, level, stream) DO UPDATE SET sections_count = EXCLUDED.sections_count
         RETURNING id`,
        [schoolId, spec.level, spec.name, spec.stream, spec.sections.length, spec.targetPassRate, spec.avgScore]
      );
      gradeIds.set(spec.key, ins.rows[0]!.id);
    }
  }

  // 3. Ensure all 100 classes (sections) exist
  const existingSecRes = await db.query<{ id: string; name: string }>(
    `SELECT id, name FROM sections WHERE school_id = $1`,
    [schoolId]
  );
  const existingSecNames = new Set(existingSecRes.rows.map((s) => s.name));

  const bulkTeachers = teacherIds.length > 1 ? teacherIds.slice(1) : teacherIds;
  let secOrderIdx = 0;
  const missingSections: Array<[string, string, string, string, number]> = [];
  for (const spec of ETHIOPIAN_GRADE_SPECS) {
    const gradeId = gradeIds.get(spec.key)!;
    for (const sName of spec.sections) {
      if (!existingSecNames.has(sName)) {
        missingSections.push([
          schoolId,
          gradeId,
          sName,
          bulkTeachers[secOrderIdx % bulkTeachers.length]!,
          52,
        ]);
      }
      secOrderIdx++;
    }
  }
  if (missingSections.length > 0) {
    const valuesSql: string[] = [];
    const params: unknown[] = [];
    for (const row of missingSections) {
      const base = params.length;
      valuesSql.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5})`);
      params.push(...row);
    }
    await db.query(
      `INSERT INTO sections (school_id, grade_id, name, homeroom_teacher_id, capacity)
       VALUES ${valuesSql.join(', ')}
       ON CONFLICT (school_id, name) DO NOTHING`,
      params
    );
  }

  // 4. Ensure all Ethiopian MoE secondary curriculum subjects exist (Grades 9–12)
  const existingSubjRes = await db.query<{ id: string; code: string; grade_level: number }>(
    `SELECT id, code, grade_level FROM subjects WHERE school_id = $1`,
    [schoolId]
  );
  const existingSubjKeys = new Set(existingSubjRes.rows.map((s) => `${s.code}-${s.grade_level}`));

  const missingSubjects: Array<[string, string, string, string, number, number, number, number]> = [];
  for (const s of ETHIOPIAN_CURRICULUM_SUBJECTS) {
    const deptId = deptIds.get(s.dept) ?? academicDeptId;
    for (const lvl of s.levels) {
      if (!existingSubjKeys.has(`${s.code}-${lvl}`)) {
        missingSubjects.push([
          schoolId,
          s.code,
          `${s.name} (G${lvl})`,
          deptId,
          lvl,
          Number((s.passRate - (lvl - 9) * 0.6).toFixed(2)),
          Number((s.avgScore + (lvl - 9) * 0.5).toFixed(2)),
          s.caProgress,
        ]);
      }
    }
  }
  if (missingSubjects.length > 0) {
    const valuesSql: string[] = [];
    const params: unknown[] = [];
    for (const row of missingSubjects) {
      const base = params.length;
      valuesSql.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8})`
      );
      params.push(...row);
    }
    await db.query(
      `INSERT INTO subjects (school_id, code, name, department_id, grade_level, pass_rate, avg_score, continuous_assessment_progress)
       VALUES ${valuesSql.join(', ')}
       ON CONFLICT (school_id, code, grade_level) DO NOTHING`,
      params
    );
  }

  // 5. Populate teacher_subject_assignments across all 100 classes & applicable Ethiopian subjects
  const [allSecRes, allSubjRes, existingAssignRes] = await Promise.all([
    db.query<{ id: string; name: string; homeroom_teacher_id: string | null; level: number; stream: string }>(
      `SELECT sec.id, sec.name, sec.homeroom_teacher_id, g.level, g.stream
       FROM sections sec
       JOIN grades g ON g.id = sec.grade_id
       WHERE sec.school_id = $1
       ORDER BY g.level ASC, sec.name ASC`,
      [schoolId]
    ),
    db.query<{ id: string; code: string; grade_level: number }>(
      `SELECT id, code, grade_level FROM subjects WHERE school_id = $1`,
      [schoolId]
    ),
    db.query<{ section_id: string; subject_id: string }>(
      `SELECT section_id, subject_id FROM teacher_subject_assignments
       WHERE school_id = $1 AND academic_year = '2018 E.C.'`,
      [schoolId]
    ),
  ]);

  const subjectByKey = new Map(allSubjRes.rows.map((s) => [`${s.code}-${s.grade_level}`, s.id]));
  const assignedPairs = new Set(existingAssignRes.rows.map((a) => `${a.section_id}:${a.subject_id}`));

  const primaryTeacherId = teacherIds[0]!;
  // Curated assignments for the primary interactive teacher account (teacher.aykel) across Grades 9–12 & new Ethiopian subjects
  // Note: 9A and 11S-A remain excluded here to preserve timetable/ABAC boundary expectations in tests.
  const primarySectionTargets = new Map<string, string[]>([
    ['12N-A', ['MATH']],
    ['10A', ['MATH', 'PHYS']],
    ['9B', ['AMH', 'AGR']],
    ['10B', ['GEO', 'ICT']],
    ['11N-A', ['MATH']],
    ['11S-B', ['ECON']],
    ['12N-B', ['PHYS']],
    ['12S-B', ['HIST']],
  ]);

  const rowsToInsert: Array<[string, string, string, string, boolean, number]> = [];
  let rrIdx = 0;

  for (const sec of allSecRes.rows) {
    const codes = getApplicableSubjectsForGradeStream(sec.level, sec.stream);
    const primaryTargets = primarySectionTargets.get(sec.name) ?? [];

    for (const code of codes) {
      const subjectId = subjectByKey.get(`${code}-${sec.level}`);
      if (!subjectId) continue;
      const pairKey = `${sec.id}:${subjectId}`;
      if (assignedPairs.has(pairKey)) continue;

      const meta = SUBJECT_META_BY_CODE.get(code);
      const periods = meta?.periodsPerWeek ?? 4;
      const usePrimary = primaryTargets.includes(code);
      const teacherId = usePrimary ? primaryTeacherId : bulkTeachers[rrIdx % bulkTeachers.length]!;
      if (!usePrimary) rrIdx++;

      const isHomeroom = sec.homeroom_teacher_id === teacherId;
      rowsToInsert.push([schoolId, teacherId, sec.id, subjectId, isHomeroom, periods]);
      assignedPairs.add(pairKey);
    }
  }

  // Batch insert assignments (150 per statement to stay well inside PostgreSQL parameter limits)
  const chunkSize = 150;
  for (let i = 0; i < rowsToInsert.length; i += chunkSize) {
    const chunk = rowsToInsert.slice(i, i + chunkSize);
    const valuesSql: string[] = [];
    const params: unknown[] = [];
    for (const r of chunk) {
      const base = params.length;
      valuesSql.push(
        `($${base + 1}, '2018 E.C.', $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6})`
      );
      params.push(...r);
    }
    await db.query(
      `INSERT INTO teacher_subject_assignments (
         school_id, academic_year, teacher_id, section_id, subject_id, is_homeroom, periods_per_week
       ) VALUES ${valuesSql.join(', ')}
       ON CONFLICT (academic_year, section_id, subject_id, teacher_id) DO NOTHING`,
      params
    );
  }

  // Ensure Head roles (Director / Vice Director) have academics.curriculum.manage & grades_sections.view
  await db.query(
    `INSERT INTO role_permissions (role_id, permission_id, max_classification)
     SELECT r.id, p.id, 'INTERNAL'
     FROM roles r
     JOIN permissions p ON p.code IN ('academics.curriculum.manage', 'grades_sections.view')
     WHERE r.code IN ('DIRECTOR', 'VICE_DIRECTOR')
     ON CONFLICT (role_id, permission_id) DO NOTHING`
  );
}
