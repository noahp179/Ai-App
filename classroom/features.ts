// The parts of TeachAID a school can turn off. Off means hidden for everyone and refused by the server. Nothing is
// deleted, so turning a part back on brings everything in it back.
export type FeatureId = 'passes' | 'quizzes' | 'points' | 'studyGroups' | 'clubs' | 'volunteer' | 'events' | 'moods' | 'surveys' | 'forms' | 'interviews' | 'lunchBus' | 'officeHours' | 'bookings' | 'training';

export interface Feature {
  id: FeatureId;
  label: string;
  help: string;
  /** API paths this part owns, without the leading /api/. */
  paths: RegExp;
}
export interface FeatureGroup {
  title: string;
  items: Feature[];
}

export const FEATURE_GROUPS: FeatureGroup[] = [
  {
    title: 'In class',
    items: [
      { id: 'passes', label: 'Hall passes', help: 'Students ask to leave class and the teacher approves it on screen.', paths: /^(classes\/[^/]+\/passes|passes\/[^/]+|school\/passes)$/ },
      { id: 'quizzes', label: 'Live quiz games', help: 'The class answers together, with a leaderboard.', paths: /^(classes\/[^/]+\/quizzes|quizzes\/.+)$/ },
      { id: 'points', label: 'Points and badges', help: 'Students earn points for steady work. Teachers can also turn them off for one class.', paths: /^$/ },
      { id: 'studyGroups', label: 'Study groups', help: 'Students set up small groups with a chat the teacher can read.', paths: /^(classes\/[^/]+\/groups|groups\/.+)$/ },
    ],
  },
  {
    title: 'School life',
    items: [
      { id: 'clubs', label: 'Clubs and teams', help: 'Clubs with members, meetings and posts.', paths: /^clubs(\/.+)?$/ },
      { id: 'volunteer', label: 'Volunteer hours', help: 'Students log hours and staff confirm them.', paths: /^(me\/volunteer(\/.+)?|volunteer(\/.+)?|school\/volunteer)$/ },
      { id: 'events', label: 'School events', help: 'Events that families can sign up for or help at.', paths: /^(events-list(\/.+)?|parent\/events(\/.+)?)$/ },
      { id: 'moods', label: 'Student check-ins', help: 'A short “how are you today?” that only the counsellor reads.', paths: /^(me\/mood|counsellor\/.+)$/ },
      { id: 'surveys', label: 'Surveys', help: 'Anonymous questions for students, families or staff.', paths: /^(surveys(\/.+)?|school\/surveys(\/.+)?)$/ },
    ],
  },
  {
    title: 'Families',
    items: [
      { id: 'forms', label: 'Forms and fees', help: 'Permission forms to sign, with online payment.', paths: /^(forms(\/.+)?|parent\/forms|payments\/.+)$/ },
      { id: 'interviews', label: 'Parent interviews', help: 'Parents book a time with a teacher.', paths: /^(interviews\/.+|parent\/interviews)$/ },
      { id: 'lunchBus', label: 'Cafeteria and buses', help: 'Lunch balances, bus stops and late-bus notices.', paths: /^((me|parent|school)\/lunch-bus(\/.+)?|school\/(buses|bus-riders)(\/.+)?|school\/lunch)$/ },
    ],
  },
  {
    title: 'Staff',
    items: [
      { id: 'officeHours', label: 'Office hours', help: 'Students book extra help with a teacher.', paths: /^office-hours(\/.+)?$/ },
      { id: 'bookings', label: 'Rooms and equipment', help: 'Staff book the gym, a lab or a laptop cart.', paths: /^(bookings(\/.+)?|school\/bookables(\/.+)?)$/ },
      { id: 'training', label: 'Staff training', help: 'Short lessons with a record of what each person finished.', paths: /^(training(\/.+)?|school\/training(\/.+)?)$/ },
    ],
  },
];
export const FEATURES = FEATURE_GROUPS.flatMap((g) => g.items);
export const isFeature = (x: unknown): x is FeatureId => FEATURES.some((f) => f.id === x);
/** The part of TeachAID an API path belongs to, if it can be turned off. */
export const featureOf = (path: string) => FEATURES.find((f) => f.paths.test(path));
