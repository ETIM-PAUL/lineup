import { brief, clr, ctx, fit, S } from './helpers';

export const batch2 = [
  // 010 missing_painting, easy, culprit 2 (Lucia, conservator)
  brief({
    case_id: 'lineup-010', title: 'The Blue Hour', theme: 'missing_painting', difficulty: 'easy',
    setting: 'Galerie Montclair, Paris, the night before an exhibition opening',
    crime: { summary: 'A small oil painting, The Blue Hour, vanished from its locked frame in the east gallery. The frame, glass and wall alarm were left untouched.', time: '10:00 p.m. to 6:00 a.m.', location: 'East gallery' },
    suspects: [
      S('Gaspard Leroy', 'Gallery owner', 'That painting was insured for less than it was worth. Ask my accountant what I lose.'),
      S('Noemi Bastide', 'Night curator', 'I walked the east gallery at midnight. It was whole.'),
      S('Lucia Ferrand', 'Painting conservator', 'I cleaned that canvas last month. I know every brushstroke on it.'),
      S('Hector Moreau', 'Courier', 'I drive pictures. I do not choose them.'),
    ],
    culprit: 2,
    clues: [
      ctx('The painting was removed from the stretcher, not cut. The stretcher bars were found in the conservation studio, clean of fingerprints.'),
      ctx('The wall alarm was switched to maintenance mode at 10:30 p.m., a mode only staff with a conservation badge can request.'),
      clr('record', 'in_cinema_ticket', [0], 'Gaspard Leroy was at a cinema with his wife from 9:30 p.m. to midnight. The ticket stubs and a bar receipt are in evidence.'),
      clr('testimony', 'on_patrol_log', [1], 'Noemi Bastide\'s patrol tablet logged 14 gallery checks with timestamps through the night, including 3:00 a.m. when the frame was already empty.'),
      fit('record', 'holds_conservation_badge', [2, 3], 'Only two badges can request maintenance mode: the conservator\'s and the one lent to the courier for the loan.'),
      clr('timeline', 'left_country_before', [3], 'Hector Moreau\'s train ticket shows he left Paris for Brussels at 8:15 p.m. and the border camera confirms it.'),
      fit('physical', 'canvas_knowledge_marks', [2, 1], 'The stretcher was removed using a conservator\'s tack lifter, found in a drawer and used by the conservator and the curator only.'),
      fit('motive', 'private_buyer_emails', [2, 0], 'Emails to a private buyer in Zurich came from an address linked to the conservator\'s phone.'),
    ],
    explanation: 'Gaspard was at the cinema, Noemi\'s patrol log put her on the floor and Hector was on a train. Only Lucia had the badge, the tool and the emails.',
  }),
  // 011 missing_painting, hard, culprit 3 (Rafferty, security consultant)
  brief({
    case_id: 'lineup-011', title: 'Frame Without a Face', theme: 'missing_painting', difficulty: 'hard',
    setting: 'Ashgrove Museum, Dutch masters wing, during a refit',
    crime: { summary: 'A portrait was cut from its frame during a night of building works. Contractors, staff and a consultant all had access.', time: 'About 1:00 a.m.', location: 'Dutch masters wing' },
    suspects: [
      S('Agnes Vickery', 'Registrar', 'Every object has a number and a paper trail. This one has an empty frame.'),
      S('Bertil Nakamura', 'Site foreman', 'My crew wears hi-vis and boots. We stand out in a museum.'),
      S('Colette Dufresne', 'Lighting designer', 'I was up a ladder all night. If I saw anything it was the ceiling.'),
      S('Rafferty Quinn', 'Security consultant', 'I wrote the security plan, which is why I know where it fails.'),
    ],
    culprit: 3,
    clues: [
      ctx('The portrait was cut with a straight blade along the inner edge of the frame and the canvas was rolled, not folded.'),
      ctx('Works permits show seven people on site that night, but only four were issued access to the Dutch masters wing.'),
      clr('record', 'permit_denied_for_wing', [1], 'Bertil Nakamura\'s crew permit covered the loading bay and the plant room only, and his badge never opened the wing doors.'),
      clr('testimony', 'on_ladder_camera', [2], 'Colette Dufresne is on the ceiling camera in the atrium from 12:20 to 1:40 a.m. as she re-aimed the spotlights.'),
      fit('record', 'wing_door_opened_1am', [3, 0], 'The wing door log shows two badge opens between 12:55 and 1:05 a.m.: the registrar\'s and the consultant\'s.'),
      fit('physical', 'blade_cut_matches_tool', [3, 0], 'The cut marks match a conservation mat knife, a tool carried by the registrar and issued to the consultant for the audit.'),
      fit('timeline', 'alone_in_wing', [3, 0], 'The registrar and the consultant were the only two people to enter the wing during the hour, with no escort on either.'),
      clr('record', 'tool_returned_receipt', [0], 'Agnes Vickery\'s mat knife was in the registry tool cabinet at 12:50 a.m. and a sealed tamper tag was still intact at 6:00 a.m.'),
    ],
    explanation: 'Bertil\'s badge never opened the wing, Colette was on camera on the ceiling, and Agnes\'s tool was sealed in the cabinet. Only Rafferty entered the wing with the knife the cut matches.',
  }),
  // 012 locked_room, medium, culprit 1 (Ludo, librarian)
  brief({
    case_id: 'lineup-012', title: 'The Study Door', theme: 'locked_room', difficulty: 'medium',
    setting: 'Harcourt House, library and study, New Year\'s Eve',
    crime: { summary: 'Sir Edmund Harcourt was found dead at his desk in a study locked from inside with the key still in the lock. The window was painted shut.', time: 'Just after midnight', location: 'Private study' },
    suspects: [
      S('Hester Vane', 'Private secretary', 'I typed his letters and kept his diary. I did not keep his secrets.'),
      S('Ludo Prentiss', 'Resident librarian', 'The study backs onto my stacks. I hear everything, and tonight I heard nothing.'),
      S('Marian Dunmore', 'Business partner', 'We argued about the sale. He won every argument, even this last one.'),
      S('Quentin Rowe', 'Family doctor', 'I was called at 12:10. I found him as you did.'),
    ],
    culprit: 1,
    clues: [
      ctx('The study key was in the lock on the inside. A thin brass tool was found in the keyhole outside, bent from use.'),
      ctx('The study has one door, and a hidden service panel behind the bookshelf leads to the library stacks. Only a few staff know it exists.'),
      clr('testimony', 'in_ballroom_at_midnight', [2], 'Marian Dunmore led the midnight toast in the ballroom with 80 guests and a photographer capturing every minute.'),
      fit('physical', 'knows_service_panel', [1, 0, 3], 'Only the librarian, the secretary and the family doctor have ever been shown the service panel.'),
      clr('record', 'telephone_log_places_him', [3], 'Quentin Rowe was on the telephone with the hospital switchboard from 11:50 until 12:08, per the exchange log.'),
      fit('physical', 'fingerprints_on_bookshelf', [1, 0], 'The inside edge of the bookshelf panel carries prints from only two people: the librarian and the secretary.'),
      clr('record', 'typed_minutes_at_midnight', [0], 'Hester Vane was in the front office at midnight typing the toast minutes, and the file timestamps show her typing at 12:01 a.m.'),
      fit('motive', 'owed_a_debt_to_victim', [1, 3], 'A loan agreement shows Ludo Prentiss and Dr. Rowe each owed Sir Edmund money, with repayment due this week.'),
    ],
    explanation: 'Marian was in the ballroom, Quentin on the phone and Hester at her typewriter. Only Ludo knew the panel, left prints on it and owed Sir Edmund the debt.',
  }),
  // 013 locked_room, easy, culprit 0 (Ines, night nurse)
  brief({
    case_id: 'lineup-013', title: 'Inside the Greenhouse', theme: 'locked_room', difficulty: 'easy',
    setting: 'Kettering Botanical Gardens, the orchid house at closing',
    crime: { summary: 'A visiting botanist was found dead in the sealed orchid house. The doors were bolted from inside and the vents too small for a person.', time: '6:30 p.m.', location: 'Orchid house' },
    suspects: [
      S('Isadora Lund', 'Garden steward', 'I lock that house myself every night. Tonight I was the one who found him.'),
      S('Bartholomew Reyes', 'Rival botanist', 'We competed for the same grant. That does not make me a murderer.'),
      S('Cassia Okafor', 'Greenhouse volunteer', 'I water the ferns and say hello to the visitors.'),
      S('Dag Hollis', 'Gardener', 'I dig, I plant and I go home at five.'),
    ],
    culprit: 0,
    clues: [
      ctx('The doors were bolted from inside, but the bolt was left slightly loose, as if reset with a thread or wire from the outside.'),
      ctx('A trail of potting soil led from the bench to the door, then stopped, as if the visitor was lifted or the killer wore overshoes.'),
      clr('record', 'badge_out_at_five', [3], 'Dag Hollis clocked out at 5:00 p.m. and the staff car park barrier camera shows his van leaving at 5:04 p.m.'),
      clr('testimony', 'at_lecture_hall', [1], 'Bartholomew Reyes gave a talk in the lecture hall from 6:00 to 7:00 p.m. to 60 people who all saw him.'),
      fit('physical', 'has_thread_and_pin_kit', [0, 2, 1], 'The loosened bolt was reset with a fine loop of thread, which only the steward, the volunteer and the rival botanist had used on the orchids.'),
      clr('record', 'on_tour_with_group', [2], 'Cassia Okafor was guiding a school group through the fern house from 6:00 to 6:45 p.m., with a teacher\'s sign-in sheet.'),
      fit('motive', 'owned_poison_from_greenhouse', [0, 1], 'The poison is a plant extract found in the potting shed, with the steward and the rival botanist both recorded as having handled it.'),
      fit('timeline', 'last_seen_with_victim', [0, 3], 'The last person seen speaking to the botanist alone was the steward, and the gardener walked past at 4:45 p.m.'),
    ],
    explanation: 'Dag had gone home, Bartholomew was on stage and Cassia was with the school group. Only Isadora, the steward, had the thread trick, the poison and was last with the victim.',
  }),
  // 014 locked_room, hard, culprit 2 (Mortimer, lighthouse keeper)
  brief({
    case_id: 'lineup-014', title: 'Tower Room Nine', theme: 'locked_room', difficulty: 'hard',
    setting: 'Skerry Point Lighthouse, a storm-bound night',
    crime: { summary: 'The visiting inspector was found dead in the top room. The only stair was watched from below and the lamp room door was locked from inside.', time: 'About 2:00 a.m.', location: 'Lamp room' },
    suspects: [
      S('Greta Solberg', 'Radio operator', 'The storm cut my radio. I was awake all night trying to fix it.'),
      S('Nils Aarden', 'Supply boatman', 'I came for the delivery and was stuck by the weather like the rest.'),
      S('Mortimer Pike', 'Lighthouse keeper', 'I tend that lamp thirty years. I know every hinge in the tower.'),
      S('Phoebe Landry', 'Inspector\'s assistant', 'I was at the base of the stair when the lamp went out.'),
    ],
    culprit: 2,
    clues: [
      ctx('The lamp room door was locked from inside, but a second small hatch to the gallery was unbolted, and the gallery railing was wet.'),
      ctx('The stair from the ground floor was watched by a lantern at the base, and nobody climbed it between midnight and 3:00 a.m.'),
      clr('record', 'radio_log_unbroken', [0], 'Greta Solberg\'s radio log has an unbroken entry every 10 minutes from midnight to 3:00 a.m., ending with a handwritten signature each time.'),
      clr('testimony', 'seen_by_watcher', [3], 'Phoebe Landry sat at the base of the stair under the lantern from midnight and the keeper\'s dog never left her side.'),
      fit('physical', 'knows_gallery_hatch', [2, 1], 'The gallery hatch is hidden behind the lamp winch and only the keeper and the supply boatman know where it is.'),
      fit('physical', 'weathered_oilskin_wet', [2, 1, 0], 'A wet oilskin coat was found on the gallery, a style worn by the keeper, the boatman and the radio operator.'),
      fit('timeline', 'outside_in_the_storm', [2, 1], 'The gallery can only be reached from outside the tower in the storm, and only the keeper and the boatman went out for the mooring lines.'),
      clr('record', 'boat_ticket_alibi', [1], 'Nils Aarden\'s boat was tied at the jetty from midnight, and the harbour master\'s radio log shows his mooring check-in at 2:10 a.m. from the quay.'),
    ],
    explanation: 'Greta\'s log and Phoebe\'s post cleared them. Mortimer and Nils both knew the hatch and went out in the storm, but Nils checked in by radio from the quay at 2:10. Only Mortimer could have used the hatch.',
  }),
];
