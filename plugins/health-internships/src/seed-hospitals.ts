import { HealthHospitalType, PluginExecutionContext } from '@eduscola/contracts';

interface SeedDepartment {
  nameFr: string;
  nameAr: string;
  maxQuota: number;
}

interface SeedHospital {
  id: string;
  nameFr: string;
  nameAr: string;
  type: HealthHospitalType;
  region: string;
  address: string;
  imageUrl: string;
  departments: readonly SeedDepartment[];
}

export const TUNISIAN_HOSPITALS: readonly SeedHospital[] = [
  {
    id: 'chu-charles-nicolle',
    nameFr: 'Établissement Public de Santé Hôpital Charles Nicolle',
    nameAr: 'مستشفى شارل نيكول تونس',
    type: 'CHU',
    region: 'Tunis',
    address: 'Boulevard du 9-Avril 1938, Bab Saadoun, Tunis',
    imageUrl: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c1/H._Charles_Nicolle_-_Tunis.jpg/960px-H._Charles_Nicolle_-_Tunis.jpg',
    departments: [
      { nameFr: 'Service des Urgences et Réanimation', nameAr: 'قسم الاستعجالي والإنعاش', maxQuota: 8 },
      { nameFr: 'Service de Chirurgie Générale', nameAr: 'قسم الجراحة العامة', maxQuota: 6 },
      { nameFr: 'Service de Pédiatrie', nameAr: 'قسم طب الأطفال', maxQuota: 5 },
      { nameFr: 'Bloc Opératoire Central', nameAr: 'قسم العمليات المركزي', maxQuota: 4 },
    ],
  },
  {
    id: 'chu-la-rabta',
    nameFr: 'Établissement Public de Santé Hôpital La Rabta',
    nameAr: 'مستشفى الرابطة تونس',
    type: 'CHU',
    region: 'Tunis',
    address: 'Jebel Lakhdar, Bab Saadoun, Tunis',
    imageUrl: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/7/7b/Hopital_La_Rabta_%D9%85%D8%B3%D8%AA%D8%B4%D9%81%D9%89_%D8%A7%D9%84%D8%B1%D8%A7%D8%A8%D8%B7%D8%A9.jpg/960px-Hopital_La_Rabta_%D9%85%D8%B3%D8%AA%D8%B4%D9%81%D9%89_%D8%A7%D9%84%D8%B1%D8%A7%D8%A8%D8%B7%D8%A9.jpg',
    departments: [
      { nameFr: 'Service de Cardiologie', nameAr: 'قسم أمراض القلب', maxQuota: 6 },
      { nameFr: 'Service des Urgences', nameAr: 'قسم الاستعجالي', maxQuota: 10 },
      { nameFr: 'Service de Pneumologie', nameAr: 'قسم أمراض الرئة', maxQuota: 4 },
    ],
  },
  {
    id: 'chu-aziza-othmana',
    nameFr: 'Hôpital Aziza Othmana',
    nameAr: 'مستشفى عزيزة عثمانة تونس',
    type: 'CHU',
    region: 'Tunis',
    address: 'Place de la Kasbah, Tunis',
    imageUrl: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/3/32/Hospital_Aziza_Othmana.jpg/960px-Hospital_Aziza_Othmana.jpg',
    departments: [
      { nameFr: "Service d'Hématologie", nameAr: 'قسم أمراض الدم', maxQuota: 4 },
      { nameFr: 'Service de Gynécologie-Obstétrique', nameAr: 'قسم أمراض النساء والتوليد', maxQuota: 6 },
      { nameFr: "Service d'Orthopédie", nameAr: 'قسم جراحة العظام', maxQuota: 5 },
    ],
  },
  {
    id: 'chu-habib-thameur',
    nameFr: 'Centre Hospitalier Universitaire Habib Thameur',
    nameAr: 'مستشفى الحبيب ثامر تونس',
    type: 'CHU',
    region: 'Tunis',
    address: '8 Rue Allala El Fassi, Montfleury, Tunis',
    imageUrl: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/0/03/H%C3%B4pital_Habib_Thameur.jpg/960px-H%C3%B4pital_Habib_Thameur.jpg',
    departments: [
      { nameFr: 'Service de Médecine Interne', nameAr: 'قسم الطب الباطني', maxQuota: 6 },
      { nameFr: 'Service de Néphrologie', nameAr: 'قسم أمراض الكلى', maxQuota: 4 },
    ],
  },
  {
    id: 'chu-mongi-slim',
    nameFr: 'Hôpital Mongi Slim La Marsa',
    nameAr: 'مستشفى المنجي سليم المرسى',
    type: 'CHU',
    region: 'Tunis',
    address: 'Sidi Daoud, La Marsa, Tunis',
    imageUrl: 'https://images.unsplash.com/photo-1512678080530-7760d81faba6?auto=format&fit=crop&w=1200&q=80',
    departments: [
      { nameFr: 'Service de Chirurgie Générale', nameAr: 'قسم الجراحة العامة', maxQuota: 5 },
      { nameFr: 'Service des Urgences', nameAr: 'قسم الاستعجالي', maxQuota: 8 },
    ],
  },
  {
    id: 'chu-sahloul',
    nameFr: 'Centre Hospitalier Universitaire Sahloul',
    nameAr: 'المستشفى الجامعي سهلول سوسة',
    type: 'CHU',
    region: 'Sousse',
    address: 'Route Ceinture Cité Sahloul, Sousse',
    imageUrl: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/3/3f/CHU_Sahloul%2C_Sousse_Tunisie_2013.JPG/960px-CHU_Sahloul%2C_Sousse_Tunisie_2013.JPG',
    departments: [
      { nameFr: 'Service des Urgences', nameAr: 'قسم الاستعجالي', maxQuota: 8 },
      { nameFr: 'Service de Orthopédie et Traumatologie', nameAr: 'قسم جراحة العظام والشرايين', maxQuota: 5 },
      { nameFr: 'Service de Réanimation Médicale', nameAr: 'قسم الإنعاش الطبي', maxQuota: 4 },
    ],
  },
  {
    id: 'chu-fattouma-bourguiba',
    nameFr: 'Centre Hospitalier Universitaire Fattouma Bourguiba',
    nameAr: 'المستشفى الجامعي فطومة بورقيبة المنستير',
    type: 'CHU',
    region: 'Monastir',
    address: 'Avenue Farhat Hached, Monastir',
    imageUrl: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/e/e0/H%C3%B4pital_Fattouma_Bourguiba_de_Monastir_photo_4_%D9%85%D8%B3%D8%AA%D8%B4%D9%81%D9%89_%D9%81%D8%B7%D9%88%D9%85%D8%A9_%D8%A8%D9%88%D8%B1%D9%82%D9%8A%D8%A8%D8%A9_%D8%A8%D8%A7%D9%84%D9%85%D9%86%D8%B3%D8%AA%D9%8A%D8%B1.jpg/960px-H%C3%B4pital_Fattouma_Bourguiba_de_Monastir_photo_4_%D9%85%D8%B3%D8%AA%D8%B4%D9%81%D9%89_%D9%81%D8%B7%D9%88%D9%85%D8%A9_%D8%A8%D8%A7%D9%84%D9%85%D9%86%D8%B3%D8%AA%D9%8A%D8%B1.jpg',
    departments: [
      { nameFr: 'Service de Néonatologie et Pédiatrie', nameAr: 'قسم طب الولدان والأطفال', maxQuota: 6 },
      { nameFr: 'Service de Gynécologie-Obstétrique', nameAr: 'قسم أمراض النساء والتوليد', maxQuota: 6 },
      { nameFr: 'Service des Urgences', nameAr: 'قسم الاستعجالي', maxQuota: 8 },
    ],
  },
  {
    id: 'chu-habib-bourguiba-sfax',
    nameFr: 'Centre Hospitalier Universitaire Habib Bourguiba',
    nameAr: 'المستشفى الجامعي الحبيب بورقيبة صفاقس',
    type: 'CHU',
    region: 'Sfax',
    address: 'Route El Ain Km 0.5, Sfax',
    imageUrl: 'https://images.unsplash.com/photo-1586773860418-d37222d8fce3?auto=format&fit=crop&w=1200&q=80',
    departments: [
      { nameFr: 'Service de Neurochirurgie', nameAr: 'قسم جراحة الأعصاب', maxQuota: 4 },
      { nameFr: 'Service des Urgences', nameAr: 'قسم الاستعجالي', maxQuota: 10 },
    ],
  },
];

export async function seedTunisianHospitals(ctx: PluginExecutionContext): Promise<void> {
  await ctx.tx(async (tx) => {
    await tx.query(
      'SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))',
      [ctx.tenantId, 'health-internships:seed-hospitals'],
    );

    for (const hospital of TUNISIAN_HOSPITALS) {
      const existing = await tx.query<{ id: string }>(
        `SELECT id
           FROM health_internships__hospital
          WHERE seed_key = $1 OR name_fr = $2
          FOR UPDATE`,
        [hospital.id, hospital.nameFr],
      );
      let hospitalId: string;
      if (existing[0]) {
        const updated = await tx.query<{ id: string }>(
          `UPDATE health_internships__hospital
              SET seed_key = $2, name_fr = $3, name_ar = $4, type = $5,
                  region = $6, address = $7, image_url = $8, updated_at = now()
            WHERE id = $1
            RETURNING id`,
          [
            existing[0].id, hospital.id, hospital.nameFr, hospital.nameAr,
            hospital.type, hospital.region, hospital.address, hospital.imageUrl,
          ],
        );
        hospitalId = updated[0].id;
      } else {
        const inserted = await tx.query<{ id: string }>(
          `INSERT INTO health_internships__hospital
             (seed_key, name_fr, name_ar, type, region, address, image_url)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id`,
          [
            hospital.id, hospital.nameFr, hospital.nameAr, hospital.type,
            hospital.region, hospital.address, hospital.imageUrl,
          ],
        );
        hospitalId = inserted[0].id;
      }

      for (const department of hospital.departments) {
        await tx.query(
          `INSERT INTO health_internships__hospital_department
             (hospital_id, name, name_ar, max_quota)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (hospital_id, name) DO UPDATE
             SET name_ar = EXCLUDED.name_ar,
                 max_quota = CASE WHEN health_internships__hospital_department.places_locked
                                  THEN health_internships__hospital_department.max_quota
                                  ELSE EXCLUDED.max_quota END,
                 updated_at = now()`,
          [hospitalId, department.nameFr, department.nameAr, department.maxQuota],
        );
      }
    }
  });
}
