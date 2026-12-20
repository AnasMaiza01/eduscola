/**
 * French — `auth` namespace (marketing bundle): sign-in, sign-up, password reset, e-mail verification, application and pre-enrolment flows. Keys are the English
 * interface text exactly as written in the source. Public-site copy is VALIDATED wording
 * (cahier des charges §12): see the note at the top of ./marketing.ts.
 */
const auth = {
  // ── AuthShell (white-labelled sign-in frame) ─────────────────────────────
  Loading: 'Chargement',
  Logo: 'Logo',
  'No institution is registered at <strong>{host}</strong>.': 'Aucun établissement n’est enregistré à l’adresse <strong>{host}</strong>.',
  'Welcome to {name}.': 'Bienvenue à {name}.',

  // ── sign-in (LoginPage) ──────────────────────────────────────────────────
  'No account matches that address. Ask your administrator to invite you first.':
    'Aucun compte ne correspond à cette adresse. Demandez d’abord à votre administrateur de vous inviter.',
  'We could not determine which school to sign you into.':
    'Impossible de déterminer à quel établissement vous connecter.',
  'The sign-in provider rejected the request. Please try again.':
    'Le fournisseur de connexion a refusé la demande. Veuillez réessayer.',
  'That sign-in link expired. Please try again.': 'Ce lien de connexion a expiré. Veuillez réessayer.',
  'Sign-in was cancelled.': 'La connexion a été annulée.',
  'Sign-in failed. Please try again.': 'La connexion a échoué. Veuillez réessayer.',
  'Enter one of your recovery codes.': 'Saisissez l’un de vos codes de récupération.',
  'Enter the 6-digit code from your authenticator app.':
    'Saisissez le code à 6 chiffres de votre application d’authentification.',
  'Use an authenticator code instead': 'Utiliser plutôt un code d’authentification',
  'Use a recovery code instead': 'Utiliser plutôt un code de récupération',
  'Verifying…': 'Vérification…',
  'Need access? Contact your administrator.': 'Besoin d’un accès ? Contactez votre administrateur.',
  // Joins the validated fragments «Pas encore de compte ?» + «Créez-en un» and
  // «Des difficultés pour vous connecter ?» + «Obtenir de l’aide» (marketing.ts).
  "Don't have an account? <link>Create one</link>": 'Pas encore de compte ? <link>Créez-en un</link>',
  'Having trouble signing in? <link>Get help</link>': 'Des difficultés pour vous connecter ? <link>Obtenir de l’aide</link>',
  'Hide password': 'Masquer le mot de passe',
  'Resend verification link': 'Renvoyer le lien de vérification',
  'Signing in…': 'Connexion…',
  'or continue with': 'ou continuer avec',
  'Sign in with Google': 'Se connecter avec Google',
  'Sign in with Microsoft': 'Se connecter avec Microsoft',

  // ── sign-up wizard (RegisterPage + registration-options.ts) ──────────────
  'Account created!': 'Compte créé !',
  'Your organization is ready — just one more step.': 'Votre organisation est prête — plus qu’une étape.',
  'Go to your sign-in page': 'Accéder à votre page de connexion',
  "Once activated, sign in at your institution's web address.":
    'Une fois votre compte activé, connectez-vous à l’adresse web de votre établissement.',
  'Check your email to verify — we sent a link to <strong>{email}</strong>. Click it to activate your account, then sign in. The link expires in 24 hours.':
    'Vérifiez votre messagerie — nous avons envoyé un lien à <strong>{email}</strong>. Cliquez dessus pour activer votre compte, puis connectez-vous. Le lien expire dans 24 heures.',
  "Didn't get it? Check your spam folder, or <link>request a new link</link>.":
    'Rien reçu ? Vérifiez vos courriers indésirables, ou <link>demandez un nouveau lien</link>.',
  "Passwords don't match.": 'Les mots de passe ne correspondent pas.',
  'or sign up with': 'ou inscrivez-vous avec',
  'Sign up with Google': 'S’inscrire avec Google',
  'Sign up with Microsoft': 'S’inscrire avec Microsoft',
  'Organization name': 'Nom de l’organisation',
  'Acme Institute': 'Institut Acme',
  'Organization code': 'Code de l’organisation',
  'Your workspace address. Lowercase letters, digits and hyphens.':
    'L’adresse de votre espace. Lettres minuscules, chiffres et tirets.',
  'Organization type': 'Type d’organisation',
  'Select organization type…': 'Choisissez le type d’organisation…',
  'Select a country…': 'Choisissez un pays…',
  Timezone: 'Fuseau horaire',
  'Contact person': 'Personne à contacter',
  'I accept the <doc>Terms & Conditions</doc>': 'J’accepte les <doc>conditions générales d’utilisation</doc>',
  'I accept the <doc>Privacy Policy</doc>': 'J’accepte la <doc>politique de confidentialité</doc>',
  Back: 'Retour',
  'Provisioning your school…': 'Création de votre établissement…',
  'Create organization': 'Créer l’organisation',
  'This creates a fresh, isolated workspace — it can take a few seconds.':
    'Cela crée un espace neuf et isolé — l’opération peut prendre quelques secondes.',
  English: 'Anglais',
  French: 'Français',
  // codeError() — same wording as the in-app "create an organization" dialog (administration.ts).
  'An organization code is required.': 'Un code d’organisation est obligatoire.',
  'Too short — use at least 2 characters.': 'Trop court — au moins 2 caractères.',
  'Too long — use at most 40 characters.': 'Trop long — 40 caractères au maximum.',
  'Lowercase letters, digits and hyphens only, starting with a letter.':
    'Lettres minuscules, chiffres et tirets uniquement, en commençant par une lettre.',
  'The code must not end with a hyphen.': 'Le code ne doit pas se terminer par un tiret.',

  // ── e-mail verification (VerifyPage; the French was the page's original copy) ──
  'Activating your account.': 'Activation de votre compte.',
  'Please wait a moment…': 'Veuillez patienter un instant…',
  'Email verified!': 'Email vérifié !',
  'Your account is now active.': 'Votre compte est maintenant actif.',
  'Email verified! You can now sign in.': 'Email vérifié ! Vous pouvez maintenant vous connecter.',
  'The link has expired': 'Le lien a expiré',
  'Invalid link': 'Lien invalide',
  'Resend the link': 'Renvoyer le lien',
  'This verification link has expired. Enter your email to receive a new one.':
    'Ce lien de vérification a expiré. Saisissez votre email pour en recevoir un nouveau.',
  'This link is not valid. Enter your email to receive a new link.':
    "Ce lien n'est pas valide. Saisissez votre email pour recevoir un nouveau lien.",
  'Enter your email to receive a new verification link.':
    'Saisissez votre email pour recevoir un nouveau lien de vérification.',
  'If an account exists for this address, a new verification link has just been sent.':
    "Si un compte existe pour cette adresse, un nouveau lien de vérification vient d'être envoyé.",
  'Get a new link': 'Recevoir un nouveau lien',

  // ── password reset (ForgotPasswordPage, ResetPasswordPage) ───────────────
  'Check your inbox': 'Consultez votre messagerie',
  'If that address has an account, a reset link is on its way.':
    'Si un compte existe pour cette adresse, un lien de réinitialisation est en route.',
  // Joins the validated fragments «Vous vous en souvenez ?» + «Retour à la connexion».
  'Remembered it? <link>Back to sign in</link>': 'Vous vous en souvenez ? <link>Retour à la connexion</link>',
  'If an account exists for <strong>{email}</strong>, we have sent it a link to choose a new password. The link expires in one hour and can be used once.':
    'Si un compte existe pour <strong>{email}</strong>, nous lui avons envoyé un lien pour choisir un nouveau mot de passe. Le lien expire au bout d’une heure et ne peut servir qu’une fois.',
  'Nothing after a few minutes? Check your spam folder, and make sure you used the address your institution registered for you.':
    'Toujours rien après quelques minutes ? Vérifiez vos courriers indésirables et assurez-vous d’avoir utilisé l’adresse que votre établissement a enregistrée pour vous.',
  'Try another address': 'Essayer une autre adresse',
  'The two passwords do not match.': 'Les deux mots de passe ne correspondent pas.',
  'Password updated': 'Mot de passe mis à jour',
  'You can now sign in with your new password.': 'Vous pouvez maintenant vous connecter avec votre nouveau mot de passe.',
  'Your password has been changed. For your security, every other session that was open has been signed out.':
    'Votre mot de passe a été modifié. Par sécurité, toutes les autres sessions ouvertes ont été déconnectées.',
  'This link has expired': 'Ce lien a expiré',
  'This link is not valid': 'Ce lien n’est pas valide',
  'Reset links last one hour and can be used once.':
    'Les liens de réinitialisation sont valables une heure et ne servent qu’une fois.',
  'Request a new one to continue.': 'Demandez-en un nouveau pour continuer.',
  'For security, a reset link is only usable for one hour and only once. Ask for a fresh one and it will work.':
    'Par sécurité, un lien de réinitialisation n’est utilisable qu’une heure et qu’une seule fois. Demandez-en un nouveau et il fonctionnera.',
  'This link may already have been used, or it may have been truncated by your email client. Ask for a fresh one.':
    'Ce lien a peut-être déjà été utilisé, ou il a pu être tronqué par votre messagerie. Demandez-en un nouveau.',
  'Request a new link': 'Demander un nouveau lien',
  'Choose a new password': 'Choisissez un nouveau mot de passe',
  "Pick something you don't use anywhere else.": 'Choisissez un mot de passe que vous n’utilisez nulle part ailleurs.',
  'Updating…': 'Mise à jour…',
  'Update password': 'Mettre à jour le mot de passe',

  // ── admission application and pre-enrolment (ApplyPage, PreEnrollPage) ──
  'Apply for admission — submit your application in a few minutes.':
    'Candidater à une admission — déposez votre candidature en quelques minutes.',
  "Thank you, {name}. Your application has been received and will be reviewed by the admissions team. You'll be contacted at {email}.":
    'Merci, {name}. Votre candidature a bien été reçue et sera examinée par le service des admissions. Vous serez contacté(e) à l’adresse {email}.',
  // Joins the validated fragment «Candidature auprès de» with the school's name.
  'Applying to <school>{name}</school>': 'Candidature auprès de <school>{name}</school>',
  'Submit a pre-enrollment request.': 'Envoyez une demande de pré-inscription.',
  "We've emailed you a confirmation. Our admissions team will review your pre-enrollment and follow up soon.":
    'Nous vous avons envoyé une confirmation par e-mail. Notre service des admissions examinera votre pré-inscription et reviendra vers vous rapidement.',
  'Click to choose a different photo': 'Cliquez pour choisir une autre photo',
  // ---- Internships: the company supervisor's public page ----
  'Internship — company supervisor': 'Stage — encadrant professionnel',
  'This link cannot be used': 'Ce lien ne peut pas être utilisé',
  'Evaluate the intern': 'Évaluer le stagiaire',
  'You can close this page.': 'Vous pouvez fermer cette page.',
  'Week {week}': 'Semaine {week}',
  'Approved': 'Approuvé',
  'Approve': 'Approuver',
  // ---- Health internships: the hospital supervisor’s public page ----
  "An evaluation link works for a limited time and can only be sent once. Ask the school for a new link if you need one.": "Un lien d’évaluation est valable pendant une durée limitée et ne peut être utilisé qu’une seule fois. Demandez un nouveau lien à l’établissement si nécessaire.",
  "Health internship — evaluation booklet": "Stage en santé — carnet d’évaluation",
  "Score each line, add your appreciation and sign with your name. The evaluation can only be sent once.": "Notez chaque ligne, ajoutez votre appréciation et signez de votre nom. L’évaluation ne peut être envoyée qu’une seule fois.",
  "Thank you — the evaluation has been sent.": "Merci — l’évaluation a bien été envoyée.",
  // ---- Internships (rebuilt): the company supervisor's link ----
  'Ask the school for a new link if you need one.': 'Demandez un nouveau lien à l’établissement si nécessaire.',
  'Grade out of 20': 'Note sur 20',
  'I confirm the internship': 'Je confirme le stage',
  'Internship of {name}': 'Stage de {name}',
  'Please confirm that your company hosts this student for this internship.': 'Merci de confirmer que votre entreprise accueille cet étudiant pour ce stage.',
  'Send the evaluation': 'Envoyer l’évaluation',
  'The evaluation has already been sent.': 'L’évaluation a déjà été envoyée.',
  'You can send the evaluation once only.': 'L’évaluation ne peut être envoyée qu’une seule fois.',
  'You confirmed this internship on {date}.': 'Vous avez confirmé ce stage le {date}.',
  'Your assessment': 'Votre appréciation',
  'companyLink::Internship': 'Stage',
  'companyLink::Company': 'Entreprise',
  'companyLink::Subject': 'Sujet',
  'companyLink::Period': 'Période',
  'companyLink::Supervisor': 'Encadrant',
  // Paid self-service registration (RegisterPage, RegisterVerifyPage, RegisterCompletePage, RegistrationPlanPicker)
  'Administrator': 'Administrateur',
  'Administrator email': 'Email de l’administrateur',
  'Ask for a new confirmation link below.': 'Demandez un nouveau lien de confirmation ci-dessous.',
  'Back to the website': 'Retour au site',
  'Checking your confirmation link…': 'Vérification de votre lien de confirmation…',
  'Choose your plan and pay securely with Stripe.': 'Choisissez votre formule et payez en toute sécurité avec Stripe.',
  'Confirm and continue': 'Confirmer et continuer',
  'Confirming your email…': 'Confirmation de votre email…',
  'Contact email': 'Email de contact',
  'Continue to secure payment': 'Passer au paiement sécurisé',
  'Creating your workspace': 'Création de votre espace',
  'Didn\'t get it? Send the link again': 'Rien reçu ? Renvoyer le lien',
  'Email confirmed': 'Email confirmé',
  'Entreprise': 'Entreprise',
  'Go to my workspace': 'Accéder à mon espace',
  'If a registration is waiting for this address, a new link is on its way.': 'Si une inscription attend cette adresse, un nouveau lien vient d’être envoyé.',
  'Institution': 'Établissement',
  'Institution type': 'Type d’établissement',
  'Institution name': 'Nom de l’établissement',
  'Loading plans…': 'Chargement des formules…',
  'Nothing was charged and no workspace was created.': 'Aucun montant n’a été prélevé et aucun espace n’a été créé.',
  'One moment.': 'Un instant.',
  'One more step before payment.': 'Encore une étape avant le paiement.',
  'Online registration is not available right now. <link>Contact us</link> to open your workspace.': 'L’inscription en ligne n’est pas disponible pour le moment. <link>Contactez-nous</link> pour ouvrir votre espace.',
  'Open this page from the browser you registered with.': 'Ouvrez cette page depuis le navigateur utilisé pour l’inscription.',
  'Payment confirmed': 'Paiement confirmé',
  'Payment is handled by Stripe. Your workspace is created as soon as the payment is confirmed.': 'Le paiement est traité par Stripe. Votre espace est créé dès que le paiement est confirmé.',
  'Payment not completed': 'Paiement non finalisé',
  'Price shown at payment': 'Prix affiché au paiement',
  'Register your institution, choose a plan and pay online. Your workspace is ready in minutes.': 'Inscrivez votre établissement, choisissez une formule et payez en ligne. Votre espace est prêt en quelques minutes.',
  'Registration status': 'Suivi de l’inscription',
  'Return to payment': 'Revenir au paiement',
  'Send a new link': 'Envoyer un nouveau lien',
  'Setting up your administrator account': 'Création de votre compte administrateur',
  'Setting up your workspace': 'Préparation de votre espace',
  'Sign in with <strong>{email}</strong> and the password you chose during registration. You are the administrator of the workspace.': 'Connectez-vous avec <strong>{email}</strong> et le mot de passe choisi lors de l’inscription. Vous êtes l’administrateur de l’espace.',
  'Start a new registration': 'Commencer une nouvelle inscription',
  'This code is already taken.': 'Ce code est déjà utilisé.',
  'This code is reserved. Please choose another one.': 'Ce code est réservé. Choisissez-en un autre.',
  'This person becomes the administrator of the workspace and signs in with this email address.': 'Cette personne devient l’administrateur de l’espace et se connecte avec cette adresse email.',
  'This registration cannot be paid any more.': 'Cette inscription ne peut plus être payée.',
  'This usually takes less than a minute. You can keep this page open.': 'Cela prend généralement moins d’une minute. Vous pouvez garder cette page ouverte.',
  'To follow your registration here, open the confirmation link from your email in this browser. We also email you as soon as your workspace is ready.': 'Pour suivre votre inscription ici, ouvrez le lien de confirmation reçu par email dans ce navigateur. Nous vous écrivons aussi dès que votre espace est prêt.',
  'Too short — use at least 3 characters.': 'Trop court — au moins 3 caractères.',
  'Unlimited teachers, classes and administrators': 'Enseignants, classes et administrateurs illimités',
  'Waiting for Stripe to confirm the payment…': 'En attente de la confirmation du paiement par Stripe…',
  'We sent a confirmation link to <strong>{email}</strong>. Open it to confirm your address, then pay securely with Stripe. The link expires in 24 hours.': 'Nous avons envoyé un lien de confirmation à <strong>{email}</strong>. Ouvrez-le pour confirmer votre adresse, puis payez en toute sécurité avec Stripe. Le lien expire dans 24 heures.',
  'We will email you a link to confirm your address. Payment comes next, on Stripe.': 'Nous vous enverrons un lien pour confirmer votre adresse. Le paiement suit, sur Stripe.',
  'Workspace': 'Espace',
  'Workspace address': 'Adresse de l’espace',
  'Workspace code': 'Code de l’espace',
  'Workspace ready': 'Espace prêt',
  'You can return to the secure payment page whenever you are ready.': 'Vous pouvez revenir à la page de paiement sécurisé quand vous le souhaitez.',
  'You can sign in now.': 'Vous pouvez vous connecter dès maintenant.',
  'Your payment is confirmed. Setting up your workspace is taking longer than expected: we retry automatically and our team has been notified. You will not be charged again, and we will email you when it is ready.': 'Votre paiement est confirmé. La préparation de votre espace prend plus de temps que prévu : nous réessayons automatiquement et notre équipe est prévenue. Vous ne serez pas débité une seconde fois, et nous vous écrirons dès qu’il sera prêt.',
  'Your workspace is created automatically as soon as the payment is confirmed.': 'Votre espace est créé automatiquement dès que le paiement est confirmé.',
  'Your workspace is ready': 'Votre espace est prêt',
  'contact@school.edu': 'contact@etablissement.fr',
  'per month': 'par mois',
  'per year': 'par an',
  'Billing period': 'Périodicité',
  'Monthly': 'Mensuel',
  'Annual': 'Annuel',
  'Plan': 'Formule',
  'Starter': 'Starter',
  'Professional': 'Professionnel',
  'Unlimited students': 'Étudiants illimités',
  'Up to {count} students': 'Jusqu’à {count} étudiants',
  'Not available': 'Non disponible',
} satisfies Record<string, string>;

export default auth;
