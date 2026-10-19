import { z } from 'zod';

/**
 * Transcript contracts — a transcript is a point-in-time SNAPSHOT of a student's
 * performance across their classes: grades grouped by class, weighted averages,
 * and an overall average. The computed snapshot is stored as JSON so a transcript
 * stays stable even if the underlying grades later change.
 *
 * All the source data is pulled over the bus at generate time (grades → classes
 * → courses, plus students); nothing here holds a cross-plugin DB FK.
 */

export const GenerateTranscriptSchema = z.object({
  studentId: z.string().min(1),
  classIds: z.array(z.string().min(1)).optional(), // omitted → all classes with grades
  includeDetails: z.boolean().optional(), // include the per-grade breakdown (default true)
});
export type GenerateTranscriptDto = z.infer<typeof GenerateTranscriptSchema>;

export const GetTranscriptsByStudentSchema = z.object({ studentId: z.string().min(1) });
export type GetTranscriptsByStudentDto = z.infer<typeof GetTranscriptsByStudentSchema>;

/** One grade line inside a transcript class entry. */
export interface TranscriptGrade {
  value: number;
  coefficient: number;
  type: string | null;
  /** The subject the mark belongs to. A class teaches many subjects, so without it the printed
   *  sheet mixed every subject's marks together (feedback #538). Absent on older snapshots. */
  courseName?: string | null;
}

/** One class block inside a transcript. */
export interface TranscriptClassEntry {
  classId: string;
  className: string | null;
  courseName: string | null;
  teacherName: string | null;
  grades: TranscriptGrade[];
  average: number;
}

/** The computed, stored transcript payload. */
export interface TranscriptData {
  student: { id: string; name: string | null; email: string | null };
  classes: TranscriptClassEntry[];
  overallAverage: number | null;
  totalCredits?: number;
}

/** A stored transcript as returned by the plugin. */
export interface TranscriptResponse {
  id: string;
  studentId: string;
  studentName: string | null;
  generatedAt: string;
  data: TranscriptData;
  downloadUrl?: string | null;
}
