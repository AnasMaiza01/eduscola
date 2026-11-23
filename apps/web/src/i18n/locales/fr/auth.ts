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
  'Internship — company supervisor': 'Stage — encadrant en entreprise',
  'This link cannot be used': 'Ce lien ne peut pas être utilisé',
  'A link works for a limited time, and a signature or an evaluation can only be sent once. Ask the school for a new link if you need one.': 'Un lien est valable pendant une durée limitée, et une signature ou une évaluation ne peut être envoyée qu’une seule fois. Demandez un nouveau lien à l’établissement si nécessaire.',
  'Evaluate the intern': 'Évaluer le stagiaire',
  'Sign the internship agreement': 'Signer la convention de stage',
  'Review the logbook': 'Valider le journal de stage',
  '{student} · {company} · {subject}': '{student} · {company} · {subject}',
  'Thank you — your answer has been sent.': 'Merci — votre réponse a bien été envoyée.',
  'You can close this page.': 'Vous pouvez fermer cette page.',
  'Give your overall assessment of the intern’s work, out of 20. You can only send it once.': 'Donnez votre appréciation générale du travail du stagiaire, sur 20. Vous ne pouvez l’envoyer qu’une seule fois.',
  'Grade (/20)': 'Note (/20)',
  'The internship was satisfactory and is validated': 'Le stage s’est bien déroulé et est validé',
  'Send my evaluation': 'Envoyer mon évaluation',
  'No agreement is waiting for a signature yet. Please ask the school.': 'Aucune convention n’attend de signature pour le moment. Rapprochez-vous de l’établissement.',
  'This agreement has already been signed.': 'Cette convention a déjà été signée.',
  'Read the agreement, then sign it by entering your full name. You can only sign once.': 'Lisez la convention, puis signez-la en saisissant votre nom complet. Vous ne pouvez signer qu’une seule fois.',
  'Read': 'Lire',
  'Your full name': 'Votre nom complet',
  'I have read the agreement and I sign it on behalf of the company.': 'J’ai lu la convention et je la signe au nom de l’entreprise.',
  'Sign the agreement': 'Signer la convention',
  'The student has not written any logbook entry yet.': 'L’étudiant n’a pas encore rédigé d’entrée dans son journal de stage.',
  'Approve each week, or send it back with a comment. You can come back to this page until the link expires.': 'Validez chaque semaine, ou renvoyez-la avec un commentaire. Vous pouvez revenir sur cette page jusqu’à l’expiration du lien.',
  'Week {week}': 'Semaine {week}',
  '{hours} h': '{hours} h',
  'Approved': 'Approuvé',
  'Approve': 'Approuver',
  'Sent back — waiting for the student’s correction.': 'Renvoyée — en attente de la correction de l’étudiant.',
  'Comment (optional)': 'Commentaire (facultatif)',
  'Send back': 'Renvoyer',
  // ---- Health internships: the hospital supervisor’s public page ----
  "An evaluation link works for a limited time and can only be sent once. Ask the school for a new link if you need one.": "Un lien d’évaluation est valable pendant une durée limitée et ne peut être utilisé qu’une seule fois. Demandez un nouveau lien à l’établissement si nécessaire.",
  "Health internship — evaluation booklet": "Stage en santé — carnet d’évaluation",
  "Score each line, add your appreciation and sign with your name. The evaluation can only be sent once.": "Notez chaque ligne, ajoutez votre appréciation et signez de votre nom. L’évaluation ne peut être envoyée qu’une seule fois.",
  "Thank you — the evaluation has been sent.": "Merci — l’évaluation a bien été envoyée.",
} satisfies Record<string, string>;

export default auth;
