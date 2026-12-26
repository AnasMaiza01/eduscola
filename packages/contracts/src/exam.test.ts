import { describe, expect, it } from 'vitest';
import { CreateExamSchema, UpdateExamSchema } from './exam';

const exam = { classId: 'c1', name: 'Cryptographie', date: '2026-12-28', startTime: '09:00', endTime: '11:00' };

describe('scheduling an exam says whether it is a DS or an exam (feedback #773)', () => {
  it.each(['ds', 'exam'])('accepts %s', (examType) => {
    expect(CreateExamSchema.parse({ ...exam, examType }).examType).toBe(examType);
  });

  it.each([undefined, '', 'quiz'])('refuses %s', (examType) => {
    const res = CreateExamSchema.safeParse({ ...exam, examType });
    expect(res.success).toBe(false);
  });

  it('lets an exam scheduled before the choice existed still be moved, without inventing one', () => {
    expect(UpdateExamSchema.parse({ date: '2026-12-29' }).examType).toBeUndefined();
  });
});
