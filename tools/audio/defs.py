#!/usr/bin/env python3
HP = {"ui": 180.0, "step": 70.0, "field": 50.0, "combat": 50.0, "big": 30.0}

CAT = {
    "ui": -20.0,
    "step": -20.0,
    "field": -16.0,
    "combat": -14.0,
    "big": -12.0,
    "music": -16.0,
    "amb": -24.0,
}

_OLD = {
    "art_noon": "A rising hot shimmer of intense heat building fast, then a searing, blinding bloom of white-hot light bursting outward with a roaring whoosh, short.",
    "art_dusk": "A deep, cold, falling hush: a low airy swell that sinks downward and drags, a heavy muffled whoosh dimming into a cold rumble, eerie, short.",
    "art_dawn": "A bright hard crack like a block of stone splitting open, sharp and powerful, with a short metallic ringing edge and a bright rising whoosh, short.",
    "art_still": "A soft warm swell of gentle light: a slow rising airy hum that blooms and settles, calm and healing, short.",
    "lens_get": "A pearl lifted out of a shell: a soft wet click, then a warm glowing tone of a rubbed wine glass swelling up with a breathy watery shimmer, magical, short.",
    "tap_heal": "A warm glowing electric hum swelling smoothly, with a soft airy shimmer flowing upward like warm light filling a glass vessel, then a gentle rising lift, calm and restorative.",
    "light_wipe": "A fast bright airy sweep that rises and blooms open, a soft warm whoosh of light passing by, under one second.",
    "valvekin_attack": "A small copper automaton lunging: the quick hiss of a piston and a clank of a metal wrench pincer snapping shut, short and mechanical.",
    "valvekin_scald": "A jet of scalding steam blasting from a small copper vent, a sharp loud hiss with sputtering boiling water, short.",
    "urnback_attack": "A giant armoured crab claw slamming down: a heavy clack of hard shell and the hollow metallic thud of a thick corroded copper tank, short.",
    "urnback_withdraw": "A big hermit crab pulling back into a heavy copper pressure tank: a scraping hollow metallic rumble, then the clack of a claw sealing the opening.",
    "boss_blackout": "A moment of silence, then a huge dark impact: a colossal deep boom of a great machine striking down in the dark, a heavy low rumble trailing away.",
    "cache_open": "A pressurised steel strongbox unsealing: a heavy metal latch clunks open and compressed air hisses out loudly from the seal in a short sharp burst, then the heavy lid creaks up.",
}

_VOLT1 = ("A real lightning strike just a few metres away, outdoors on a wet steel deck at night: a short rising "
          "electrical crackle and sizzle for a third of a second, then an immediate, extremely close thunder crack, a sharp "
          "tearing snap with a heavy low boom under it, then a short rolling rumble and a little hiss of steam off the wet "
          "steel, realistic, about two seconds.")
PARTS = {
    "volt_lead": dict(dur=1.0, takes=4,
                      text="A fast rising crackle and sizzle of high-voltage static electricity building up: sharp electric crackling getting louder and denser for half a second, then it stops, realistic."),
}

_FIRE5 = ("A real fire explosion outdoors on a steel deck: a quick sharp intake of air, then a deep, heavy, body-felt "
          "detonation of fuel, a rolling roar of flame that burns down quickly with a brief crackle, and small debris "
          "pattering onto the steel, realistic, about one and a half seconds.")

SFX = {
    "ui_tap": dict(cat="ui", mix=-32, n=2, takes=3, single=True, dur=0.5, max=0.16, expect={"cen": [900, 12000]},
                   text="A single tiny soft click of a small metal toggle switch, close, dry, very short."),
    "ui_confirm": dict(cat="ui", mix=-30, dur=0.6, max=0.45, expect={"cen": [700, 12000]},
                       text="A small relay clicking shut, followed by the soft click of a little valve opening with a tiny puff of air, gentle and mechanical, close, very short."),
    "ui_back": dict(cat="ui", mix=-31, dur=0.5, max=0.32, expect={"cen": [400, 10000]},
                    text="A small metal switch flicked back off with a soft muted click, gentle and mechanical, close, very short."),
    "ui_error": dict(cat="ui", mix=-30, dur=0.5, max=0.4, expect={"cen": [200, 6000]},
                     text="Two dull muted clicks of a stuck relay, low and soft, mechanical, close, very short."),

    "step_metal": dict(cat="step", mix=-33, n=4, takes=2, dur=4.5, max=0.4, slice=True, expect={"cen": [300, 9000]},
                       text="Four slow separate footsteps of heavy buckled diving boots on a steel grating catwalk, a hollow metallic clank with a slight rattle of the grating on each step, one step every second, close, dry."),
    "step_stone": dict(cat="step", mix=-33, n=4, takes=2, dur=4.5, max=0.3, slice=True, expect={"cen": [300, 7000]},
                       brief="Footsteps of heavy boots on wet concrete.",
                       text="Four slow separate footsteps of a light leather boot on smooth hard stone that is slightly damp, one step every second, close, dry, no reverb."),
    "step_wet": dict(cat="step", mix=-33, n=4, takes=2, dur=4.5, max=0.42, slice=True, expect={"cen": [300, 9000]},
                     text="Four slow separate footsteps of heavy buckled boots splashing through shallow rain puddles on a concrete floor, a small splash on each step, one step every second, close, dry."),

    "cache_open": dict(cat="field", mix=-25, dur=2.0, max=1.9, limit_db=10.0, takes=4, prompts=[(1, _OLD["cache_open"])],
                       brief="A steel supply crate opening: two latches, then a lid rising on a gas strut.",
                       text="A steel supply crate opening: two heavy metal latches flipped open one after the other, clack, clack, then the lid rising smoothly on a gas strut with a soft pneumatic hiss, short."),
    "core_get": dict(cat="field", mix=-24, dur=1.4, max=1.4, takes=4, prompts=[(1, _OLD["lens_get"])], limit_db=9.0,
                     brief="A crystal seating into a steel socket with a short bright resonant hum.",
                     text="A faceted crystal pushed into a steel socket: a firm metallic click as it seats, then a short, bright, resonant electric hum that swells and fades, short."),
    "item_get": dict(cat="field", mix=-26, dur=1.0, max=0.9,
                     brief="Picking up a small glass bottle of medicine: a soft clink and a slosh.",
                     text="Picking up a small corked glass bottle of spring water: a soft clink of glass on shell and the water sloshing inside, short."),
    "aid_heal": dict(cat="field", mix=-25, dur=2.0, max=2.0, takes=4, prompts=[(1, _OLD["tap_heal"])],
                     brief="A wall-mounted first-aid station: a pneumatic hiss, then a soft warm swell.",
                     text="A wall-mounted first-aid station: a short pneumatic hiss of an injector, then a soft warm swell of a gentle electric hum rising and settling, calm and restorative."),
    "sign_read": dict(cat="field", mix=-29, single=True, dur=0.5, max=0.3, expect={"cen": [400, 12000]},
                      text="A single small metallic tick of a fingernail tapping a thin steel notice plate, dry, very short."),
    "core_shutdown": dict(cat="big", mix=-19, dur=10.0, max=10.0, min=8.0, expect={"cen": [60, 4000]}, compose=True,
                          brief="The shutdown lever thrown, then a vast reactor winding down: a long descending turbine whine, steam venting, settling into quiet.",
                          text="A huge reactor shutting down: a heavy steel lever thrown with a loud clunk, then a vast turbine winding down, a long deep whine slowly descending in pitch, steam venting in a long hiss, the machinery slowing and settling into quiet."),
    "battle_wipe": dict(cat="combat", mix=-22, dur=1.0, max=0.9, stereo=True, takes=4, prompts=[(1, _OLD["light_wipe"])],
                        compose=True,
                        brief="A fast steel slash across the screen with a bright metallic ring and a low thump.",
                        text="A fast steel blade slash sweeping across, a sharp swish with a bright metallic shing of the edge and a low heavy thump at the end, under one second."),

    "turn_hero": dict(cat="ui", mix=-29, dur=0.5, max=0.35,
                      brief="A soft quick airy swish with a small tap, a turn cue.",
                      text="A soft quick airy swish with a small wet tap on a shell, a gentle cue, very short."),
    "strike_swing": dict(cat="combat", mix=-27, n=2, takes=3, dur=0.6, max=0.45,
                         text="A fast swing of a long steel glaive through the air, a sharp heavy whoosh with a thin metallic shing of the blade edge, short."),
    "strike_hit": dict(cat="combat", mix=-21, n=2, takes=3, dur=0.6, max=0.5, hp=90.0, limit_db=10.0,
                       brief="A heavy steel blade hitting an armoured foe, a sharp crunchy metallic impact.",
                       text="A heavy steel blade chopping into wet kelp and rusted metal, a sharp crunchy metallic impact with a wet slap, short and punchy."),
    "strike_crit": dict(cat="big", mix=-18, dur=1.0, max=0.9,
                        text="A powerful hooked steel blade strike cleaving through rusted metal and thick black sludge, a heavy crunching impact with a short bright ring of steel and a wet splatter, punchy."),
    "timing_clean": dict(cat="combat", mix=-26, single=True, dur=0.5, max=0.25, expect={"cen": [1200, 12000]},
                         text="A crisp small glassy tick, a fingernail flicking the rim of a thin glass, bright and very short."),
    "timing_perfect": dict(cat="combat", mix=-23, dur=0.8, max=0.5, expect={"cen": [1200, 12000]},
                           text="A crisp, bright, tight metallic tick of a small steel latch snapping shut, with a quick warm airy swell after it, very short and clean."),
    "parry": dict(cat="combat", mix=-22, dur=0.6, max=0.5,
                  text="A steel blade deflecting a heavy blow: a sharp scraping clash of steel on steel with a quick whoosh, short."),
    "parry_perfect": dict(cat="combat", mix=-20, dur=0.9, max=0.7, expect={"cen": [1000, 12000]},
                          text="A crisp bright clash of a steel blade knocking aside a heavy steel claw, a clean ringing scrape of steel on steel that is cut short, with a tiny hiss, short."),
    "guard_up": dict(cat="combat", mix=-25, dur=0.6, max=0.5, takes=4, limit_db=1.0,
                     prompts=[(1, "Bracing a long steel pipe haft to block: a firm metallic thump, the clank of a heavy brass shoulder plate and a quick creak of leather, short.")],
                     brief="Bracing to block: a firm dull thump of a steel haft, a dead clank of a shoulder plate, a creak of leather.",
                     text="Bracing a long steel pipe haft to block: a firm, dull, muted thump of wrapped metal, the dead, short clank of a heavy shoulder plate and a quick creak of leather, with no ringing, short."),
    "hurt_hero": dict(cat="combat", mix=-22, dur=0.7, max=0.6,
                      brief="A heavy blow landing on a woman in leather and steel armour: a dull body thud, a rattle of armour, a short pained breath.",
                      text="A heavy blow landing on a woman in sailcloth and shell armour: a dull body thud, a rattle of shell scales, and a short sharp pained breath, short."),

    "art_fire": dict(cat="big", mix=-15.5, dur=2.0, max=1.8, takes=12, tp=-1.6, drive_db=2.5, lowpass=7000.0,
                     prompts=[(1, _OLD["art_noon"]),
                              (3, "A hot roaring burst of fire: a fast deep whoosh of flame igniting and blasting outward with one smooth powerful roar, then gone, short."),
                              (5, _FIRE5), (7, _FIRE5)],
                     brief="Blaze, a real fire explosion: a quick intake of air, a deep body-felt detonation, a roaring fire tail with a brief crackle, and debris pattering down, about 1.6 s.",
                     text="A big fuel-tank explosion outdoors on a steel deck at night, heard from a safe distance: a short rush of air drawn in, then one deep, heavy, low boom you feel in your chest, a rolling roar of burning fuel that dies down quickly with a faint crackle of flames, and chunks of metal debris clattering onto the steel, realistic, big, deep and heavy, about one and a half seconds."),
    "art_wind": dict(cat="combat", mix=-20, dur=1.4, max=1.4, takes=4, prompts=[(1, _OLD["art_dusk"])],
                     brief="Wind: a hard rushing gust that sweeps across.",
                     text="A hard rushing gust of wind sweeping fast across from one side to the other, a powerful roaring whoosh of air, short."),
    "art_frost": dict(cat="combat", mix=-20, dur=1.5, max=1.5, takes=4, prompts=[(1, _OLD["art_dawn"])],
                      brief="Frost: a fast freeze, then a sharp crack and shatter of ice.",
                      text="A fast freeze: a quick rising crisp hiss of ice forming, then a sharp hard crack and a crunchy shatter of thick ice breaking apart, dry, short."),
    "art_mend": dict(cat="combat", mix=-22, dur=1.8, max=1.8, takes=4, prompts=[(1, _OLD["art_still"])],
                     brief="Mend: a soft warm swell, healing.",
                     text="Healing: a soft warm swell of breathy air with a low, gentle hum underneath, rising slowly and settling, calm, short, with no ringing tones."),

    "art_volt": dict(cat="big", mix=-15.5, n=2, dur=2.0, max=1.85, takes=16, tp=-1.6, crack_at=0.40, shelf_db=-4.0,
                     lowpass=10000.0, allow=("thunder or lightning",), prompts=[(k, _VOLT1) for k in (1, 3, 5, 7)],
                     brief="Arc, a real lightning strike on a foe a few metres away, outdoors on a wet steel deck at night: a short rising electrical crackle and sizzle (about 0.35 s), then a very close thunder crack, a sharp tearing snap with a heavy low boom under it, then a short rolling tail with a little sizzle of steam off the wet deck.",
                     text="Lightning striking a wet steel deck a few metres away at night, in this order: first a fast rising crackle and sizzle of static electricity building up for half a second, then a sudden, extremely close thunder crack, a sharp tearing snap with a heavy low boom under it, then a short rolling rumble and a hiss of steam off the wet steel, realistic."),

    "flow_gain": dict(cat="ui", mix=-28, single=True, dur=0.5, max=0.35,
                      text="A single tiny bright tick of a brass gauge needle clicking up a notch, with a short soft warm hum, very short."),
    "break": dict(cat="big", mix=-18, dur=1.0, max=0.9, expect={"cen": [100, 3000]},
                  brief="A foe's guard breaking: a heavy muffled impact and a splintering crunch.",
                  text="A thick sea shell cracking apart with a low heavy thump, a splintering crunch of shell shards, punchy, short."),
    "foe_hit": dict(cat="combat", mix=-22, n=2, takes=3, dur=0.5, max=0.4,
                    brief="A solid hit on a foe: a meaty thwack with a crunch.",
                    text="A solid hit on a creature made of wet kelp and barnacled shell, a meaty wet thwack with a crunch, short."),
    "foe_ko": dict(cat="combat", mix=-21, dur=1.4, max=1.3,
                   text="A creature collapsing and dissolving: a bursting hiss of steam, a fizz of tiny sparks and a dry scatter of rust flakes falling on steel, short."),
    "trooper_burst": dict(cat="combat", mix=-23, n=3, takes=6, dur=1.2, max=1.0, tp=-1.6,
                          brief="A three-round burst from a short carbine outdoors on a steel deck at night: three tight, punchy shots in about 0.4 s, then a short industrial echo tail.",
                          text="A three-round burst from a short military carbine fired outdoors on a steel deck at night: three tight, fast, punchy gunshots within half a second, then a short echo off steel walls, realistic, dry, short."),
    "trooper_aimed": dict(cat="big", mix=-18, n=2, takes=4, dur=1.8, max=1.6, tp=-1.6,
                          brief="One heavy single rifle round outdoors at night: a deep, powerful crack with a longer echo tail off steel structures.",
                          text="One single heavy rifle shot fired outdoors on a steel deck at night: a deep, powerful, punchy crack with a long rolling echo off steel structures, realistic, one shot only."),
    "drone_shot": dict(cat="combat", mix=-24, n=3, takes=14, dur=0.8, max=0.6, tp=-1.6, shelf_db=-4.0,
                       prompts=[(k, "A small hovering security drone firing its twin light guns: a quick, sharp double snap of two small-calibre shots, light and mechanical, with a tiny metallic clack, realistic, very short.") for k in (1, 3, 5)],
                       brief="A small hovering machine's twin guns: a quick, sharp, light double snap, lighter than a carbine.",
                       text="Two light small-calibre gunshots fired a split second apart outdoors on a steel deck at night: two sharp, dry, real firearm cracks, thinner and lighter than a rifle, with a tiny mechanical clack and a very short echo, real recording, very short."),
    "ricochet": dict(cat="combat", mix=-23, n=3, takes=6, dur=0.8, max=0.6, tp=-1.6,
                     brief="Rounds sparking off a steel blade on a parry: a hard, dry metallic spang and a spit of sparks, no ringing sustain.",
                     text="A bullet glancing off a steel blade: a hard, dry metallic spang and a short whizzing zip as it flies off, with a spit of sparks, short, no ringing tone."),
    "gun_aim": dict(cat="ui", mix=-28, takes=2, dur=0.8, max=0.75, tp=-1.6,
                    brief="A carbine shouldered: a short rustle and a small servo whir with a click as a sight lamp switches on.",
                    text="A short carbine being raised to the shoulder: a quick rustle of webbing, the clack of the stock, then a tiny electric servo whir and a small click as a sight switches on, quiet, short."),
    "cases": dict(cat="step", mix=-30, takes=2, dur=1.2, max=1.0, tp=-1.6,
                  brief="Two or three spent cases dropping and skittering on a steel deck, quiet and dry.",
                  text="Two or three spent bullet cases dropping onto a steel deck and skittering briefly: small, dry metallic clicks and a short rattle, quiet, short."),
    "bullet_hit": dict(cat="combat", mix=-23, takes=2, dur=0.6, max=0.45, tp=-1.6,
                       brief="A round thumping into padded body armour: a dull, heavy, punchy thud.",
                       text="A bullet hitting thick padded body armour: a dull, heavy, punchy thud with a slight snap of fabric, realistic, very short."),
    "drone_burn": dict(cat="combat", mix=-23, dur=1.2, max=1.1, takes=4, prompts=[(1, _OLD["valvekin_scald"])],
                       brief="A short jet of flame from a small burner.",
                       text="A short jet of flame from a small gas burner nozzle: a quick ignition and a roaring hiss of fire, cut off quickly, short."),
    "crawler_attack": dict(cat="combat", mix=-21, dur=0.9, max=0.8, takes=4, prompts=[(1, _OLD["urnback_attack"])],
                           brief="A heavy robot's hydraulics and a heavy steel claw slamming.",
                           text="A heavy security robot striking: a hydraulic hiss and whine as a big steel claw arm drives forward, then a heavy metal slam, powerful and short."),
    "crawler_guard": dict(cat="combat", mix=-25, dur=1.0, max=0.9, takes=4, prompts=[(1, _OLD["urnback_withdraw"])],
                          brief="Armour plates clamping shut, a servo whine.",
                          text="Heavy riveted armour plates clamping shut with a solid metallic clank, over a short rising electric servo motor whine, short."),

    "boss_wake": dict(cat="big", mix=-16, dur=4.5, max=4.5, expect={"cen": [80, 3500]},
                      brief="A great guard machine powering up and rising.",
                      text="A colossal steel machine waking: heavy pistons starting to pump, steam hissing from many valves, huge riveted plates groaning, a deep rising mechanical rumble."),
    "boss_ram": dict(cat="big", mix=-16, dur=1.6, max=1.5, expect={"cen": [60, 3000]},
                     brief="A massive piston ram.",
                     text="A giant steam-driven piston ram slamming forward into steel, a huge deep metallic boom with a burst of steam and clattering debris, very heavy."),
    "boss_vent": dict(cat="big", mix=-20, dur=1.6, max=1.5,
                      brief="A blast of scalding steam.",
                      text="A huge industrial steam vent blasting open, a broad roaring hiss of high-pressure steam with rattling metal valves, short."),
    "boss_shutters": dict(cat="big", mix=-18, dur=2.2, max=2.2,
                          brief="Heavy slatted cooling shutters clattering open.",
                          text="Heavy steel shutters on a huge machine slamming open one after another, loud metal clangs and grinding, with a blast of hissing steam, powerful."),
    "boss_overload_tick": dict(cat="combat", mix=-22, dur=1.2, max=1.2, compose=True, expect={"cen": [60, 4000]},
                               brief="A rising capacitor whine with a heavy relay clunk (one per count).",
                               text="A large capacitor charging: a low electronic whine climbing steadily in pitch for one second, then one heavy relay clunk, mechanical and ominous."),
    "boss_overload": dict(cat="big", mix=-15, dur=1.6, max=1.5, takes=4, prompts=[(1, _OLD["boss_blackout"])], expect={"cen": [40, 3000]},
                          brief="One huge energy cannon blast (the game plays it three times in quick succession).",
                          text="One huge energy cannon blast: a deep charged thump and a heavy roaring discharge of raw power that slams out and ends quickly, very powerful, a single shot."),

    "surge_ready": dict(cat="combat", mix=-24, dur=1.4, max=1.3,
                        text="Power gathering: a deep warm swell of pressure rising and holding, a soft glowing hum with a bright glassy glint at the top, short."),
    "surge_cast": dict(cat="big", mix=-16, dur=2.4, max=2.4, compose=True,
                       brief="Steel Storm: three big sweeping cuts of a steel polearm.",
                       text="Three big sweeping cuts of a long steel polearm in quick succession, each a heavy powerful whoosh with a ringing metallic shing of the blade, the last one the strongest."),
    "levelup": dict(cat="field", mix=-22, dur=1.6, max=1.6, takes=4,
                    prompts=[(1, "A quick rising harp glissando over a warm upward rush of water and air, uplifting, short.")],
                    brief="Level up: a quick, warm, uplifting rise.",
                    text="A quick warm upward rush of air rising into a soft, swelling analogue synth pad chord that blooms and settles, uplifting and bright but smooth, short."),
    "victory": dict(cat="field", mix=-23, dur=1.8, max=1.8,
                    text="A slow bloom of warm light: a soft warm swell of air and a glowing hum rising and opening out, then settling, uplifting, short."),
    "defeat": dict(cat="field", mix=-22, dur=2.5, max=2.5,
                   text="A deep slow sinking whoosh as the light drains away, a warm hum sagging down into a muffled low rumble that fades into darkness, somber, short."),
}

RETIRED = {
    "trooper_attack": "A security guard's stun baton swung hard through the air, a dull hard crack as it strikes armour, then a short sharp electric buzz, short.",
    "drone_attack": "A small hovering security drone darting in: two small ducted fans whirring up in pitch, then a quick metallic jab of a thin steel prod, short and mechanical.",
}

RETEXT = {
    "core_get": "A faceted crystal pushed firmly into a steel socket: a solid metallic click as it locks, then a short, soft electrical hum like a small transformer powering up, swelling for half a second and fading, no ringing tone.",
    "boss_overload_tick": "A big electrical capacitor bank charging: a low synthetic electric hum that clearly rises in pitch and grows louder for one second, then one heavy mechanical relay clunk that cuts it off, ominous.",
    "timing_perfect": "A crisp, bright metallic tick of a small steel latch snapping shut, followed at once by a short, clearly audible warm airy whoosh that swells and fades within half a second, clean.",
    "battle_wipe": "A fast steel blade slash sweeping across: a sharp airy swish with a short, dry, gritty scrape of steel that stops dead, then a low heavy thump, no ringing tone, under one second.",
    "art_mend": "Healing: a soft, warm, breathy whoosh of air that rises slowly and settles, like a long calm exhale, with a deep, soft, low rumble underneath, gentle, no tones, no notes, no chimes, short.",
    "guard_up": "Bracing to block: a firm, heavy, muffled thud of a padded leather shoulder guard and a gloved grip tightening on a cloth-wrapped haft, a short creak of thick leather, dull and soft, no metal, no ringing, short.",
    "sign_read": "A single soft, dull knock of a knuckle on a thick enamelled steel sign, muted and dead with no ringing, dry, very short.",
    "strike_crit": "A powerful steel blade strike cleaving into heavy armour plate: a loud, crunching, splintering metal impact with a wet splatter and a deep thud, dry and punchy, no ringing tone.",
}
RETEXT2 = {
    "levelup": (5, "A quick warm upward whoosh of rushing air with a deep, soft rising hum underneath, like a big machine smoothly powering up, uplifting, short, no musical notes."),
}


PUNCH = {
    "strike_swing": dict(hp=120.0, since=4, takes=7, n=2, dur=0.7, max=0.5, mix=-24,
                         text="A huge heavy two-handed polearm swung hard through the air: a deep, forceful, fast whoosh with real weight behind it, cinematic game weapon swing, short."),
    "strike_hit": dict(hp=100.0, presence_db=3.0, since=4, takes=9, n=3, dur=1.0, max=0.75, mix=-17.5, limit_db=10.0, drive_db=3.0, thump=0.5,
                       brief="A heavy polearm blade smashing into an armoured foe: a deep, powerful, crunching impact.",
                       text="A massive two-handed polearm blade smashing into heavy steel body armour: a huge, deep, bass-heavy punch with a hard metallic crunch and a burst of debris, cinematic game combat impact, tight, dry and powerful."),
    "strike_crit": dict(hp=85.0, presence_db=3.0, since=5, takes=9, dur=1.4, max=1.2, mix=-15, drive_db=3.0, thump=0.6,
                        brief="A devastating critical blow splitting armour: an enormous boom with a tearing metal crunch.",
                        text="A devastating critical blow of a giant steel blade splitting thick armour plate: an enormous deep boom, a violent tearing metal crunch and a sharp crack as shards scatter, cinematic game critical hit, huge, dry and punchy."),
    "foe_hit": dict(hp=100.0, presence_db=3.0, since=4, takes=8, n=2, dur=0.9, max=0.6, mix=-19, limit_db=10.0, drive_db=3.0, thump=0.4,
                    brief="A blast of force slamming into an armoured foe: a deep punchy thump with a hard crack.",
                    text="A blast of force slamming into an armoured body: a deep punchy thump with a hard crack and a short burst of pressure, cinematic game impact, tight, dry and heavy."),
    "foe_ko": dict(hp=80.0, since=3, takes=6, dur=1.6, max=1.4, mix=-18,
                   brief="An armoured enemy crashing down onto a steel deck, gear clattering, final.",
                   text="A heavily armoured enemy crashing down onto a steel deck: a heavy body slam, armour plates and gear clattering, then a short hiss as it goes still, weighty and final."),
    "hurt_hero": dict(hp=100.0, presence_db=2.0, since=3, takes=6, dur=0.9, max=0.7, mix=-19, drive_db=2.0, thump=0.4,
                      brief="A hard blow slamming into a woman in leather and steel armour: a deep body impact, a crack of armour, a short grunt.",
                      text="A heavy impact on leather and steel armour: a deep padded body thud with a sharp crack of an armour plate and a short breathy grunt of effort, close, punchy and dry, game sound effect."),
    "parry": dict(hp=110.0, since=3, takes=6, dur=0.8, max=0.6, mix=-19, drive_db=2.0,
                  brief="A steel blade knocking aside a powerful strike: a loud, hard, dry clash of thick steel with a short scrape.",
                  text="A heavy steel blade knocking aside a powerful strike: a loud, hard clash of thick steel on steel with a spray of sparks and a short gritty scrape, dull and dry, cut off at once, cinematic game parry."),
    "break": dict(hp=85.0, presence_db=2.0, since=3, takes=6, dur=1.3, max=1.1, mix=-15, drive_db=3.0, thump=0.6, expect={"cen": [100, 4500]},
                  brief="A foe's guard shattering: a huge deep slam, armour plate cracking apart, heavy pieces dropping.",
                  text="An enemy's armoured guard shattering: a huge deep slam, thick armour plate cracking apart and splintering, heavy pieces dropping onto steel, cinematic game impact, powerful and dry."),
    "bullet_hit": dict(hp=110.0, presence_db=2.0, since=3, takes=6, dur=0.7, max=0.5, mix=-20, drive_db=2.0, thump=0.3,
                       brief="A bullet punching into body armour at close range: a hard, deep, punchy thwack with a snap.",
                       text="A bullet punching into body armour at close range: a hard, deep, punchy thwack with a sharp snap, dry and heavy."),
    "crawler_attack": dict(hp=85.0, presence_db=2.0, since=5, takes=8, dur=1.1, max=0.95, mix=-18, drive_db=2.0, thump=0.5,
                           brief="A heavy robot lunging: a hydraulic surge and a massive steel claw slamming down with a deep boom.",
                           text="A heavy industrial robot lunging: a fast hydraulic surge, then a massive steel claw slamming down hard on steel plate with a deep boom and a crunch, powerful and dry."),
    "boss_ram": dict(hp=60.0, presence_db=2.0, since=3, takes=6, dur=1.8, max=1.6, mix=-14, drive_db=3.0, thump=0.6,
                     brief="A giant armoured machine ramming: a rising mechanical roar and an enormous crushing steel collision.",
                     text="A giant armoured machine ramming at full speed: a short rising mechanical roar, then an enormous crushing steel collision with a deep boom that shakes the room, cinematic, huge and dry."),
}
for _n, _o in PUNCH.items():
    SFX[_n].pop("prompts", None)
    SFX[_n].update(_o)
SFX["parry_perfect"].update(mix=-18, hp=110.0, drive_db=2.0, thump=0.6)


def take_text(d, k):
    for first, text in d.get("prompts", []):
        if first <= k < first + 2:
            return text
    return d["text"]


def sfx_text(name, k):
    d = SFX[name]
    if k >= d.get("since", 10 ** 9):
        return d["text"]
    if name in RETEXT2 and k >= RETEXT2[name][0]:
        return RETEXT2[name][1]
    if k > d.get("takes", 2) and name in RETEXT:
        return RETEXT[name]
    return take_text(d, k)


def sfx_brief(name):
    d = SFX[name]
    return d.get("brief") or d["text"]


AMB = {
    "amb_field": dict(cat="amb", mix=-35, takes=6, dur=30, loop=True, lowpass=3500.0, notch_tones=True,
                      prompts=[(1, "Continuous dark industrial ambience inside a vast deep shaft: distant heavy machinery thrumming steadily, a soft hiss of steam from a vent, slow drips falling into a puddle close by, and a low wind moving through the huge open shaft, dark and steady."),
                               (3, "Continuous night ambience outside a huge industrial reactor high above a city: a deep steady machinery hum, a soft hiss of steam from vents, slow drips into a puddle close by, wind moving past steel railings, and the far-off low hum of a big city spread out below, dark and steady.")],
                      brief="Night high on the outside of a reactor above a city: a deep, soft machinery hum, a low wind, the far-off hum of the city below. Calm and even.",
                      text="Continuous, calm night ambience high on the outside of a huge industrial reactor above a city: a deep, soft, steady machinery hum and a low, gentle wind, with the faint, far-off hum of a city far below. Dark, smooth and even, nothing sudden. No dripping, no hissing steam, no high-pitched tones, no metallic pings, no clanks, no beeps."),
}

NO = "no piano, no cello, no bells, no chimes"

COMMON_NO = (f"{NO.capitalize()}, no glockenspiel, no celesta, no music box, no tubular bells, no gong, no choir, "
             "no drum kit, no electric guitar, no bell-like synth tones")
REGISTER = ("No cellos anywhere: the violins and violas play high, the double basses stay far below, and the middle "
            "register belongs to the French horns and the synth pads.")

W2 = {
    "title": "Original instrumental title theme for a dark fantasy game set in an industrial city at the foot of a colossal sea wall, at night. A lonely, beautiful, melodic theme: the dark sea pressing behind thick glass. Slow, about 66 bpm, D minor, spacious and tender, melodic and cinematic. Warm analogue synthesiser pads breathe slowly underneath; a solo concert harp plays the main melody, simple and memorable; a solo French horn answers it from far away; violins and violas sustain high and soft; double basses hold long low notes. Very soft industrial percussion: now and then a distant, muffled, dull thud on a thick steel plate, like a great pump far away. "
             + COMMON_NO + ". Structure: 0:00-0:12 warm synth pads alone, dark and still, one distant muffled thud; 0:12-0:40 the harp plays the main melody over the pads and the horn answers; 0:40-1:10 violins and violas take up the melody with the harp, warm and aching, then settle back; 1:10-1:32 the harp plays the main melody again exactly as at 0:12, over the same pads, quiet and unresolved, flowing back to the beginning so the piece can loop.",
    "field": "Original instrumental exploration music for a dark fantasy game: walking at night through a flooded industrial pumphouse at the foot of a colossal sea wall, steam and distant machinery. Brooding and unhurried, about 80 bpm, 4/4, E minor, melodic and cinematic, at one steady level from start to finish with no big build-up and no ending. A slow mechanical pulse runs underneath the whole time: a soft analogue synth bass pulse, a muffled rhythmic knock on metal pipes like a pump working far away, and a soft frame drum. Warm analogue synthesiser pads. Over it a hammered dulcimer plays a simple melody you remember, later taken up by violins and violas; a French horn adds a slow countermelody; double basses underneath. "
             + COMMON_NO + ". Structure: 0:00-0:10 the mechanical pulse and pads alone; 0:10-0:40 the hammered dulcimer plays the main melody; 0:40-1:10 violins and violas take the melody and the horn answers; 1:10-2:00 a quieter middle passage, the pulse never stops, the dulcimer and horn trade fragments of the melody; 2:00-2:26 the main melody returns on the hammered dulcimer exactly as at 0:10, at the same level, without an ending so the piece can loop.",
    "battle": "Original instrumental battle music for a dark fantasy game: a fight on steel catwalks in a flooded pumphouse at night. Driving and urgent, about 150 bpm, 4/4, A minor, full intensity from the first bars to the last with no slow build and no ending. A strong, heroic, memorable melody played by French horns and violins in unison, over a pumping analogue synth bass in driving eighth notes, pounding frame drums and dull, dry industrial hits on steel plates and pipes; violas and double basses drive the rhythm; a hammered dulcimer doubles fast runs. "
              + COMMON_NO + ". Structure: 0:00-0:06 drums and synth bass kick in; 0:06-0:36 the heroic melody on horns and violins; 0:36-1:06 a second strain, violas and dulcimer answer, the drive never lets up; 1:06-1:36 the heroic melody returns higher at the same intensity; 1:36-1:54 the first strain again exactly as at 0:06, without an ending so the piece can loop.",
    "boss": "Original instrumental boss battle music for a dark fantasy game: a towering guardian machine of riveted steel and brass wakes at the foot of a sea wall. Heavy and relentless, a great machine waking, about 120 bpm, 4/4, C minor, melodic and cinematic. Low brass (trombones and tubas) and French horns blast a heavy, menacing theme; violas and double basses saw a driving ostinato that climbs; pounding low frame drums and heavy, dull, dry industrial hits on thick steel plates and pipes like pistons and a steam hammer; a dark analogue synth drone and a pulsing synth bass; violins with urgent tremolo above. Full weight within the first fifteen seconds, then held relentlessly at the same level to the end, with no ending. "
            + COMMON_NO + ". Structure: 0:00-0:12 a low synth drone and slow heavy steel hits, the machine waking; 0:12-0:45 the ostinato and pounding drums lock in and the low brass states the theme; 0:45-1:20 horns and violins take the theme higher over the same relentless drive; 1:20-1:56 a darker passage where low brass and steel hits trade blows, just as loud; 1:56-2:16 the ostinato and the low brass theme again exactly as at 0:12, without an ending so the piece can loop.",
    "victory": "A short original victory flourish for a dark fantasy game, about 8 seconds, warm and gentle, not a fanfare. Warm analogue synthesiser pads swell, a concert harp plays one short rising phrase, a solo French horn and soft violins answer and resolve onto a held, warm major chord, which rings out and fades. "
               + COMMON_NO + ", no trumpets, no sparkle effects.",
}

W3 = {
    "title": "Original instrumental title theme for a dark fantasy game set in a city built down the inside walls of a colossal shaft, so deep that the sky is only a small bright disc very far up. A lonely, beautiful, melodic theme, looking up at that far-off disc of sky. Slow, about 64 bpm, D minor rising to F major, spacious and tender, melodic and cinematic. Warm analogue synthesiser pads breathe slowly underneath; a solo concert harp plays the main melody, simple and memorable; a solo French horn answers it from far away; violins sustain very high and soft; double basses hold long low notes far below. " + REGISTER + " Very soft industrial percussion: now and then a distant, muffled, dull thud on a thick steel plate, like a great machine far below. "
             + COMMON_NO + ". Structure: 0:00-0:12 warm synth pads alone, still and wide, one distant muffled thud; 0:12-0:40 the harp plays the main melody over the pads and the horn answers; 0:40-1:10 high violins take up the melody with the harp, warm and aching, then settle back; 1:10-1:32 the harp plays the main melody again exactly as at 0:12, over the same pads, quiet and unresolved, flowing back to the beginning so the piece can loop.",
    "field": "Original instrumental exploration music for a dark fantasy game: walking the iron stairs and catwalks of a city built down the inside walls of a vast shaft, glass pipes of glowing daylight running past, steam and distant machinery. Brooding and unhurried, about 80 bpm, 4/4, E minor, melodic and cinematic, at one steady level from start to finish with no big build-up and no ending. A slow mechanical pulse runs underneath the whole time: a soft analogue synth bass pulse, a muffled rhythmic knock on metal pipes like a machine working far away, and a soft frame drum. Warm analogue synthesiser pads. Over it a hammered dulcimer plays a simple melody you remember, later taken up by high violins; a French horn adds a slow countermelody; double basses far underneath. " + REGISTER + " "
             + COMMON_NO + ". Structure: 0:00-0:10 the mechanical pulse and pads alone; 0:10-0:40 the hammered dulcimer plays the main melody; 0:40-1:10 high violins take the melody and the horn answers; 1:10-2:00 a quieter middle passage, the pulse never stops, the dulcimer and horn trade fragments of the melody; 2:00-2:26 the main melody returns on the hammered dulcimer exactly as at 0:10, at the same level, without an ending so the piece can loop.",
    "battle": "Original instrumental battle music for a dark fantasy game: a fight on narrow steel catwalks high in a vast shaft. Driving, urgent and heroic, about 150 bpm, 4/4, A minor, full intensity from the first bars to the last with no slow build and no ending. A strong, heroic, memorable melody played by French horns and violins in unison, over a pumping analogue synth bass in driving eighth notes, pounding frame drums and dull, dry industrial hits on steel plates and pipes; violas high and double basses low drive the rhythm; a hammered dulcimer doubles fast runs. " + REGISTER + " "
              + COMMON_NO + ". Structure: 0:00-0:06 drums and synth bass kick in; 0:06-0:36 the heroic melody on horns and violins; 0:36-1:06 a second strain, violas and dulcimer answer, the drive never lets up; 1:06-1:36 the heroic melody returns higher at the same intensity; 1:36-1:54 the first strain again exactly as at 0:06, without an ending so the piece can loop.",
    "boss": "Original instrumental boss battle music for a dark fantasy game: a towering guardian machine of riveted steel and brass wakes at the bottom of a vast shaft. Heavy and relentless, a great machine waking, about 120 bpm, 4/4, C minor, melodic and cinematic. Low brass (trombones and tubas) and French horns blast a heavy, menacing theme; double basses saw a driving ostinato far below; pounding low frame drums and heavy, dull, dry industrial hits on thick steel plates and pipes like pistons and a steam hammer; a dark analogue synth drone and a pulsing synth bass; violins with urgent tremolo high above. " + REGISTER + " Full weight within the first fifteen seconds, then held relentlessly at the same level to the end, with no ending. "
            + COMMON_NO + ". Structure: 0:00-0:12 a low synth drone and slow heavy steel hits, the machine waking; 0:12-0:45 the ostinato and pounding drums lock in and the low brass states the theme; 0:45-1:20 horns and violins take the theme higher over the same relentless drive; 1:20-1:56 a darker passage where low brass and steel hits trade blows, just as loud; 1:56-2:16 the ostinato and the low brass theme again exactly as at 0:12, without an ending so the piece can loop.",
    "victory": "A short original victory flourish for a dark fantasy game, about 8 seconds: warmth arriving, like daylight pouring in. Warm and gentle, not a fanfare. Warm analogue synthesiser pads swell up, a concert harp plays one short rising phrase, a solo French horn and soft high violins answer and resolve onto a held, warm major chord, which glows and fades. "
               + COMMON_NO + ", no trumpets, no sparkle effects.",
}

W4_BOSS = ("Original instrumental boss battle music for a dark fantasy game: a towering guard machine of riveted dark steel wakes on a platform at the top of a reactor, high above an industrial city at night. Heavy and relentless, a great machine waking, about 120 bpm, 4/4, C minor, melodic and cinematic. "
           "The low end is carried only by a deep, pulsing analogue synth bass, low brass (trombones and tubas) and pounding drums. French horns and low brass blast a heavy, menacing theme. A section of violins and violas plays high, urgent tremolo and driving figures, always high and always as a full section. Pounding low frame drums and big low drums; the industrial hits are dead, muted, unpitched thuds of hammers on thick steel plates and pipes, short, with no ring and no pitch. A dark analogue synth drone underneath. "
           "No double basses and no low bowed strings of any kind in this track. No tuned metal percussion of any kind and no mallet instruments: no marimba, no xylophone, no vibraphone, no anvil. "
           + COMMON_NO + ". Full weight within the first fifteen seconds, then held relentlessly at the same level to the end, with no ending. Structure: 0:00-0:12 a low synth drone and slow heavy dead thuds, the machine waking; 0:12-0:45 the synth bass ostinato and pounding drums lock in and the low brass states the theme; 0:45-1:20 horns and the high strings take the theme higher over the same relentless drive; 1:20-1:56 a darker passage where low brass and the drums trade blows, just as loud; 1:56-2:16 the synth bass ostinato and the low brass theme again exactly as at 0:12, without an ending so the piece can loop.")

W4_TITLE = ("Original instrumental title theme for a dark fantasy game: a great industrial city at night, seen from far away, thousands of small lights in the haze. A lonely, beautiful, melodic theme with a melody of its own, not based on any existing tune. Slow, about 64 bpm, D minor, spacious and tender, melodic and cinematic. Warm analogue synthesiser pads breathe slowly underneath; a solo concert harp plays the main melody, simple and memorable; a solo French horn answers it from far away; violins sustain very high and soft; double basses hold long low notes far below. "
            + REGISTER + " Very soft industrial percussion: now and then a distant, muffled, dull thud on a thick steel plate, like a great machine far away, with no ring. "
            + COMMON_NO + ". Structure: 0:00-0:12 warm synth pads alone, still and wide, one distant muffled thud; 0:12-0:40 the harp plays the main melody over the pads and the horn answers; 0:40-1:10 high violins take up the melody with the harp, warm and aching, then settle back; 1:10-1:32 the harp plays the main melody again exactly as at 0:12, over the same pads, quiet and unresolved, flowing back to the beginning so the piece can loop.")

COMMON_NO5 = (f"{NO.capitalize()}, no electric piano, no organ, no harpsichord, no glockenspiel, no celesta, "
              "no music box, no vibraphone, no marimba, no xylophone, no tubular bells, no gong, no harp, no dulcimer, "
              "no choir, no voices, no vocal ooh or aah, no whistle, no theremin, no sine-wave or whistling synth lead, "
              "no high violins, no flute, no piccolo, no arpeggiator, no sequencer, no fast arpeggios, no sixteenth-note "
              "figures, no hi-hats, no cymbals, no shakers, no tambourine, no risers, no electric guitar, no drum kit")
_CALM = ("Everything stays in the low and middle register: the melody never rises above the top of the treble staff. "
         "Fewer notes, more space, soft attacks. ")
W5 = {
    "title": ("Original instrumental title theme for a dark fantasy game: a great industrial city at night, seen from far away, its lights soft in the haze. Slow and calm, a little melancholy, about 66 bpm, 4/4, D minor, warm and low. "
              "A soft, warm analogue synthesiser pad breathes underneath the whole time, low and dark, never bright. A solo clarinet in its low, warm register plays a simple, slow melody of its own that you could hum, in long phrases with rests between them; a solo French horn answers it quietly in the middle register; a nylon-string acoustic guitar plucks a few slow, sparse notes and chords. A soft, low synth bass holds long notes. "
              + _CALM + "Steady, even dynamics from start to finish: no build-up, no swell to a climax, no big hits, no ending. "
              + COMMON_NO5 + ". Structure: 0:00-0:08 the pad and the guitar alone; 0:08-0:40 the clarinet plays the melody and the horn answers; 0:40-1:15 the horn takes the melody and the clarinet answers, the guitar continues sparsely; 1:15-1:55 the clarinet plays the melody again exactly as at 0:08, at the same quiet level, without an ending so the piece can loop."),
    "field": ("Original instrumental exploration music for a dark fantasy game: walking quietly at night along the catwalks and streets of a great industrial city, machinery humming far away. Quiet, unhurried and warm, about 84 bpm, 4/4, E minor: background music that almost disappears behind play. "
              "An easy walking pulse the whole time: a soft, round, low synth bass walking in slow quarter notes, a lightly brushed frame drum and soft muted hand percussion. A warm, low analogue synth pad underneath. A nylon-string acoustic guitar plays a sparse, simple figure and a melody you could hum in the middle register, in short phrases with plenty of rests; now and then a soft French horn or a low clarinet answers with a few long notes. "
              + _CALM + "One steady, quiet level from the first bar to the last: no build-up, no climax, no ending. "
              + COMMON_NO5 + ". Structure: 0:00-0:10 bass, brushed drum and pad alone; 0:10-0:45 the guitar plays the main melody; 0:45-1:20 the horn answers with a slow second phrase while the guitar plays sparse chords; 1:20-2:10 a sparser middle passage at the same level, the pulse never stops, the guitar and clarinet trade short fragments with long rests; 2:10-2:50 the guitar plays the main melody again exactly as at 0:10, at the same quiet level; 2:50-3:05 the pulse alone as at the beginning, without an ending so the piece can loop."),
    "battle": ("Original instrumental battle music for a dark fantasy game: a fight on steel catwalks high above an industrial city at night. Energetic through rhythm and bass, not through high or fast notes: mid-tempo, about 112 bpm, 4/4, A minor, strong and determined. "
               "A driving, punchy analogue synth bass in steady eighth notes and big low drums (a deep bass drum, low toms, a dry frame drum on the backbeat) carry the energy; dull, dry, muted thuds on steel plates add weight. A strong, memorable melody of its own in the middle register, played by French horns and trombones in unison, in clear phrases with rests between them; a low, warm synth pad holds the harmony. "
               + _CALM + "One steady level from the first bars to the last: no slow build, no big stabs, no ending. "
               + COMMON_NO5 + ". Structure: 0:00-0:08 drums and synth bass lock in; 0:08-0:40 the brass melody; 0:40-1:15 a second strain, horns and trombones answer each other over the same groove; 1:15-1:55 a sparser passage at the same level, drums and bass keep driving, the brass plays short low motifs; 1:55-2:35 the main brass melody again exactly as at 0:08, at the same level; 2:35-3:05 the groove as at the start, without an ending so the piece can loop."),
    "boss": ("Original instrumental boss battle music for a dark fantasy game: a towering guard machine of riveted dark steel on a platform at the top of a reactor, high above an industrial city at night. Heavy, slow and menacing, about 92 bpm, 4/4, C minor; the tension comes from dark, unresolved harmony, not from speed or high pitch. "
             "Low brass (trombones, tubas and French horns) plays a heavy, slow theme in the low and middle register, in phrases with rests; a deep analogue synth bass pulses in slow, steady notes; big low drums (a deep bass drum, low toms) and dead, muted, unpitched thuds of hammers on thick steel plates mark the beat; a dark, low synth pad holds dissonant chords. No double basses and no low bowed strings, no tuned metal percussion, no anvil. "
             + _CALM + "Full weight from the first bars, then held at exactly the same level to the end: it never builds, never rises, no big stabs, no ending. "
             + COMMON_NO5 + ". Structure: 0:00-0:08 drums and synth bass; 0:08-0:40 the low brass states the theme; 0:40-1:15 the horns answer with a second, darker phrase over the same drive; 1:15-1:55 the low brass and the drums trade heavy blows at the same level; 1:55-2:35 the theme again exactly as at 0:08, without an ending so the piece can loop."),
}

W5B = {
    "battle": ("Original instrumental battle music for a dark fantasy game: a fight on steel catwalks high above an industrial city at night. Energetic through rhythm and bass, not through high or fast notes: mid-tempo, about 108 bpm, 4/4, A minor, strong and determined. "
               "The energy comes from big low drums (a deep bass drum and low toms in a steady, driving pattern, a dry frame drum on the backbeat) and a punchy, warm analogue synth bass in steady eighth notes. The melody is played only by real brass: French horns and trombones in unison, in the middle register, a strong, simple tune of its own in clear phrases with rests between them. A low, warm, soft synth pad holds the chords underneath. No synth lead of any kind, no lead synthesizer, no saw lead, no synth melody, no strings. "
               + _CALM + "One steady level from the first bars to the last: no slow build, no big stabs, no ending. "
               + COMMON_NO5 + ". Structure: 0:00-0:08 drums and synth bass lock in; 0:08-0:40 the brass melody; 0:40-1:15 a second strain, the horns and trombones answer each other over the same groove; 1:15-1:50 a sparser passage at the same level, drums and bass keep driving, the brass plays short low calls; 1:50-2:25 the main brass melody again exactly as at 0:08, at the same level; 2:25-2:50 the groove as at the start, without an ending so the piece can loop."),
    "boss": ("Original instrumental boss battle music for a dark fantasy game: a towering guard machine of riveted dark steel on a platform at the top of a reactor, high above an industrial city at night. Heavy, slow and menacing, a slow half-time pulse at about 76 bpm, 4/4, C minor; the tension comes from dark, unresolved harmony, not from speed, repetition or high pitch. "
             "Low brass (trombones, tubas, French horns) plays a heavy, slow theme in long notes in the low and middle register, with rests between phrases. A deep, soft analogue synth bass holds long notes, one or two per bar, following the harmony. Big, slow low drums (a deep bass drum and low toms) and dead, muted, unpitched thuds on thick steel plates mark a heavy half-time beat. A dark, low, warm synth pad holds dissonant chords. No strings of any kind (no violins, no violas, no cellos, no double basses, no synth strings), no ostinato, no arpeggios, no repeating fast figures, no tuned metal percussion, no anvil. "
             + _CALM + "Full weight from the first bars, then held at the same level to the end: it never builds, no big stabs, no ending. "
             + COMMON_NO5 + ". Structure: 0:00-0:08 drums and synth bass; 0:08-0:40 the low brass states the theme; 0:40-1:10 the horns answer with a second, darker phrase; 1:10-1:45 the low brass and the drums trade slow, heavy blows at the same level; 1:45-2:20 the theme again exactly as at 0:08, without an ending so the piece can loop."),
    "victory": ("A short original victory flourish for a dark fantasy game, about 8 seconds: warmth arriving, calm and gentle, not a fanfare. A warm analogue synth pad swells softly; two French horns and a low clarinet play one short, simple rising phrase in the middle register and settle onto a held, warm major chord that fades gently. Soft attacks, low and middle register only. "
                + COMMON_NO5 + ", no trumpets, no plucked instruments, no sparkle effects."),
}

_SUM = {
    "title": "A slow, calm, slightly melancholy title theme: a great industrial city at night, seen from far away. A warm low synth pad, a low clarinet melody you could hum answered by a French horn, sparse nylon-string guitar, a soft synth bass. Warm, low and steady. No piano, no cello, no bells, no chimes.",
    "field": "Quiet, unhurried exploration music that almost disappears behind play: a soft walking synth bass, brushed frame drum and hand percussion, a warm pad, a sparse nylon-string guitar melody in the middle register, a few long horn or clarinet notes. Steady and low. No piano, no cello, no bells, no chimes.",
    "battle": "Energetic mid-tempo battle music driven by rhythm and bass: punchy synth bass in eighth notes, big low drums, low brass chord stabs, a muted low guitar riff; an instrumental groove with no lead line. Steady, no high or fast lines. No piano, no cello, no bells, no chimes.",
    "boss": "Heavy, slow, menacing boss music: low brass theme, deep pulsing synth bass, big low drums and dead steel thuds, a dark pad holding dissonant chords. Tension from harmony, level throughout. No piano, no cello, no bells, no chimes.",
    "victory": "A short warm flourish, 6 to 9 seconds, warmth arriving, not a fanfare: a warm synth pad swell, French horns and a low clarinet playing one short rising phrase and settling on a held, warm major chord. No piano, no cello, no bells, no chimes.",
}

MUSIC = {
    "title": dict(mix=-28, lufs=-20.0, loop=True, target=100.0, search=[5.0, 25.0], tol=0.09, takes=6, ms=115000),
    "field": dict(mix=-29.5, lufs=-20.0, loop=True, target=163.0, search=[5.0, 25.0], tol=0.075, takes=5, ms=185000),
    "battle": dict(mix=-27, lufs=-18.0, loop=True, target=155.0, search=[3.0, 10.0], tol=0.03, takes=8, ms=165000,
                   lowpass_for={"battle_t5": 2200.0}),
    "boss": dict(mix=-26, lufs=-18.0, loop=True, target=127.0, search=[5.0, 15.0], tol=0.05, takes=9, ms=140000,
                 lowshelf=(140.0, -3.0)),
    "victory": dict(mix=-24.5, lufs=-18.0, loop=False, takes=7, ms=9000),
}
_W3_FROM = {"title": 3, "field": 3, "battle": 3, "boss": 3, "victory": 4}
_W5_FROM = {"title": 6, "field": 5, "battle": 5, "boss": 8}
for _n, _d in MUSIC.items():
    _d["summary"] = _SUM[_n]
    _d["prompts"] = [(1, W2[_n]), (_W3_FROM[_n], W3[_n])]
MUSIC["boss"]["prompts"].append((5, W4_BOSS))
MUSIC["title"]["prompts"].append((4, W4_TITLE))
for _n, _k in _W5_FROM.items():
    MUSIC[_n]["prompts"].append((_k, W5[_n]))
for _n, _k in {"battle": 6, "boss": 9, "victory": 6}.items():
    MUSIC[_n]["prompts"].append((_k, W5B[_n]))


_BATTLE_POS = ["instrumental groove", "rhythm section only", "mid-tempo battle groove, 104 bpm, 4/4, A minor",
               "deep driving bass drum and low toms", "dry frame drum on the backbeat",
               "punchy warm analogue synth bass in steady eighth notes", "short low brass chord stabs, trombones and tubas",
               "palm-muted low baritone guitar riff, clean and dark", "dark, determined, steady",
               "low and middle register only", "original instrumental"]
_BATTLE_NEG = ["melody", "lead melody", "lead synth", "synth lead", "saw lead", "whistle", "theremin", "high notes",
               "violins", "strings", "flute", "piano", "electric piano", "organ", "cello", "bells", "chimes",
               "glockenspiel", "music box", "celesta", "vibraphone", "marimba", "xylophone", "harp", "dulcimer",
               "arpeggiator", "sequencer", "fast arpeggios", "hi-hats", "cymbals", "shakers", "tambourine", "risers",
               "build-up", "choir", "vocals", "lyrics", "distorted guitar", "guitar solo"]
_BATTLE_NO = "{instrumental, rhythm section only, no melody, no lead, no piano, no cello, no bells, no chimes}"
MUSIC_PLANS = {
    ("battle", 7): {"chunks": [
        {"text": "[Groove A]\n{drums and synth bass groove at full strength from the first bar; low trombones and tubas play short chord stabs on the off-beats; a palm-muted low baritone guitar riff locks with the bass}\n" + _BATTLE_NO,
         "duration_ms": 40000, "positive_styles": _BATTLE_POS, "negative_styles": _BATTLE_NEG},
        {"text": "[Groove B]\n{the same groove at the same level; the low brass stabs move to new chords; the muted guitar riff answers the bass}\n" + _BATTLE_NO,
         "duration_ms": 40000, "positive_styles": _BATTLE_POS, "negative_styles": _BATTLE_NEG},
        {"text": "[Groove C]\n{the same groove at the same level; low toms and frame drum fill the bars; the brass stabs are sparse and low}\n" + _BATTLE_NO,
         "duration_ms": 45000, "positive_styles": _BATTLE_POS, "negative_styles": _BATTLE_NEG},
        {"text": "[Groove A again]\n{the groove exactly as at the start, at the same level, with no ending}\n" + _BATTLE_NO,
         "duration_ms": 40000, "positive_styles": _BATTLE_POS, "negative_styles": _BATTLE_NEG},
    ]},
}
_BATTLE_POS8 = ["instrumental groove", "rhythm section only", "mid-tempo battle groove, 100 bpm, 4/4, D minor",
                "driving low hand drums and frame drums", "deep bass drum", "plucked upright bass, deep and driving",
                "palm-muted low baritone guitar riff, clean and dark", "tense, determined, steady",
                "low and middle register only", "original instrumental"]
_BATTLE_NEG8 = _BATTLE_NEG + ["brass", "trumpets", "trombones", "horns", "tuba", "synth brass", "orchestral hits",
                              "stabs", "synth pads"]
MUSIC_PLANS[("battle", 8)] = {"chunks": [
    {"text": "[Groove A]\n{low hand drums, frame drums and a deep bass drum drive a steady groove from the first bar; a plucked upright bass plays a driving riff; a palm-muted low baritone guitar riff locks with it}\n" + _BATTLE_NO,
     "duration_ms": 40000, "positive_styles": _BATTLE_POS8, "negative_styles": _BATTLE_NEG8},
    {"text": "[Groove B]\n{the same groove at the same level; the bass and the muted guitar riff move to a second chord}\n" + _BATTLE_NO,
     "duration_ms": 40000, "positive_styles": _BATTLE_POS8, "negative_styles": _BATTLE_NEG8},
    {"text": "[Groove C]\n{the same groove at the same level; the hand drums fill the bars, the guitar riff thins out, the bass keeps driving}\n" + _BATTLE_NO,
     "duration_ms": 45000, "positive_styles": _BATTLE_POS8, "negative_styles": _BATTLE_NEG8},
    {"text": "[Groove A again]\n{the groove exactly as at the start, at the same level, continuing with no ending}\n" + _BATTLE_NO,
     "duration_ms": 40000, "positive_styles": _BATTLE_POS8, "negative_styles": _BATTLE_NEG8},
]}


def music_prompt(name, k):
    p = None
    for first, text in MUSIC[name]["prompts"]:
        if k >= first:
            p = text
    return p


_R8_NO = "{instrumental, original melody, no piano, no cello, no bells, no chimes}"
_R8_NEG = ["piano", "grand piano", "electric piano", "cello", "solo cello", "bells", "chimes", "tubular bells",
           "glockenspiel", "music box", "celesta", "vibraphone", "choir", "vocals", "voice", "lyrics", "whistle",
           "theremin", "saw lead", "harsh synth lead", "dubstep", "EDM drop", "trap hi-hats", "lo-fi", "vinyl crackle",
           "distorted guitar solo"]


def _r8(pos, sections):
    return {"chunks": [{"text": f"[{title}]\n{{{what}}}\n{_R8_NO}", "duration_ms": ms, "positive_styles": pos,
                        "negative_styles": _R8_NEG} for title, ms, what in sections]}


_R8_TITLE = _r8(
    ["original instrumental main theme", "1990s Japanese role-playing game soundtrack", "orchestral with warm synthesizer",
     "slow and wistful, 72 bpm, 4/4, D minor", "memorable singable melody", "solo oboe melody",
     "French horn countermelody", "warm string section, violins and violas", "harp arpeggios", "soft timpani",
     "nostalgic, noble, bittersweet"],
    [("Intro", 20000, "quiet low strings hold a slow chord progression in D minor; a harp plays gentle rising arpeggios; a soft warm synthesizer pad underneath"),
     ("Theme A", 35000, "a solo oboe plays the main theme: a slow, singable, bittersweet melody in long phrases, over harp arpeggios and warm strings"),
     ("Theme B", 40000, "the violins take the melody higher and fuller, a French horn sings a noble countermelody, soft timpani rolls under the peak, then it settles"),
     ("Theme A again", 30000, "the solo oboe plays the main theme again exactly as before over harp arpeggios and warm strings, continuing with no ending")])
_R8_FIELD = _r8(
    ["original instrumental exploration theme", "1990s Japanese role-playing game soundtrack", "orchestral with synthesizer",
     "92 bpm, 4/4, E minor", "steady pulsing synth bass ostinato", "soft low drums and hand percussion",
     "brooding string section, violins and violas", "memorable melancholy melody", "flute and clarinet melody",
     "French horn answers", "mysterious, determined, a vast industrial city at night"],
    [("Theme A", 40000, "a steady pulsing synth bass ostinato and soft low drums set a walking pace; low strings hold dark chords; a flute plays a memorable, melancholy melody in long phrases"),
     ("Theme B", 45000, "the same pulse continues; a clarinet takes over the melody and a French horn answers it; the strings move through warmer chords"),
     ("Bridge", 40000, "the pulse thins to bass and soft percussion; pizzicato strings and a harp trade short phrases; quiet tension"),
     ("Theme A again", 40000, "the opening returns exactly: pulsing synth bass, soft low drums, low strings and the flute melody as at the start, continuing with no ending")])
_R8_BATTLE = _r8(
    ["original instrumental battle theme", "1990s Japanese role-playing game battle music", "orchestral rock with synthesizer",
     "fast and driving, 152 bpm, 4/4, E minor", "syncopated driving electric bass riff", "tight rock drum kit with snare fills",
     "staccato string ostinato, violins and violas", "bold brass melody, trumpets and French horns",
     "heroic, urgent, exciting", "memorable melody"],
    [("Intro", 8000, "a short punchy intro: staccato strings and a syncopated electric bass riff with snare hits, building straight into the theme"),
     ("Theme A", 40000, "the driving bass riff and rock drums at full strength; staccato strings chug; trumpets and French horns play a bold, memorable, heroic melody"),
     ("Theme B", 40000, "the same drive; the violins take over with a soaring answering melody while the brass punches short chords; the bass riff climbs"),
     ("Break", 30000, "drums and the syncopated bass riff alone with quick string runs, tension building with snare fills"),
     ("Theme A again", 40000, "the main theme returns exactly as before: driving bass riff, rock drums, staccato strings and the bold brass melody, continuing with no ending")])
_R8_BOSS = _r8(
    ["original instrumental boss battle theme", "1990s Japanese role-playing game boss music",
     "dramatic orchestral rock with synthesizer and pipe organ", "140 bpm, 4/4, C minor", "pounding drums and timpani",
     "aggressive low brass riff, trombones and tubas", "driving electric bass", "urgent string ostinato",
     "menacing pipe organ chords", "desperate, powerful, relentless", "memorable dark melody on trumpets and violins"],
    [("Intro", 10000, "a menacing pipe organ chord and heavy timpani hits, then the drums kick in"),
     ("Theme A", 38000, "pounding drums and a driving electric bass; trombones and tubas play an aggressive low riff; an urgent string ostinato; trumpets carry a dark, memorable melody"),
     ("Theme B", 38000, "the same drive; the violins take the melody higher over pipe organ chords; the low brass riff answers"),
     ("Break", 26000, "the drums drop to timpani and bass; the pipe organ and strings climb step by step, building dread"),
     ("Theme A again", 38000, "the main theme returns exactly as before: pounding drums, electric bass, the low brass riff, the string ostinato and the trumpet melody, continuing with no ending")])
_R8_VICTORY = ("A short original victory fanfare for a role-playing game, about 8 seconds, like a 1990s Japanese console RPG "
               "soundtrack: bright trumpets and French horns play a quick, triumphant, rising fanfare phrase of their own with "
               "snare drum and timpani, the strings join, and it ends on a bright, held major chord with a cymbal swell. "
               "Joyful and proud. No piano, no cello, no bells, no chimes, no choir, no vocals.")

MUSIC_PLANS.update({("title", 7): _R8_TITLE, ("title", 8): _R8_TITLE, ("field", 6): _R8_FIELD, ("field", 7): _R8_FIELD,
                    ("battle", 9): _R8_BATTLE, ("battle", 10): _R8_BATTLE, ("boss", 10): _R8_BOSS, ("boss", 11): _R8_BOSS})
MUSIC["victory"]["prompts"].append((8, _R8_VICTORY))
MUSIC["title"].update(mix=-20, lufs=-16.0, target=75.0, search=[15.0, 32.0], tol=0.12, ms=125000,
                      summary="A slow, wistful, memorable main theme: a solo oboe melody over harp and warm strings, a French horn countermelody, soft timpani. No piano, no cello, no bells, no chimes.")
MUSIC["field"].update(mix=-22, lufs=-16.0, target=125.0, search=[2.0, 14.0], tol=0.1, ms=165000,
                      summary="A moody, melodic exploration theme: pulsing synth bass, soft low drums, brooding strings, a melancholy flute and clarinet melody, French horn answers. No piano, no cello, no bells, no chimes.")
MUSIC["battle"].update(mix=-19.5, lufs=-16.0, target=110.0, search=[4.0, 16.0], tol=0.1, ms=158000,
                       summary="A fast, driving, heroic battle theme: syncopated electric bass riff, rock drums, staccato strings, a bold brass melody. No piano, no cello, no bells, no chimes.")
MUSIC["battle"].pop("lowpass_for", None)
MUSIC["boss"].update(mix=-19, lufs=-16.0, target=102.0, search=[6.0, 18.0], tol=0.1, ms=150000,
                     summary="A dark, relentless boss theme: pounding drums and timpani, a low brass riff, urgent strings, pipe organ chords, a dark trumpet melody. No piano, no cello, no bells, no chimes.")
MUSIC["boss"].pop("lowshelf", None)
MUSIC["victory"].update(mix=-18.5, lufs=-16.0,
                        summary="A short, bright, triumphant fanfare, 6 to 9 seconds: trumpets and French horns, snare and timpani, ending on a held major chord. No piano, no cello, no bells, no chimes.")

_R9_FIELD = _r8(
    ["original instrumental exploration theme", "1990s Japanese role-playing game soundtrack", "orchestral with synthesizer",
     "88 bpm, 4/4, D minor", "steady pulsing synth bass ostinato in eighth notes", "soft low drums and hand percussion",
     "brooding string section, violins and violas", "slow melody in long held notes moving by step",
     "clarinet melody", "French horn answers", "muted trumpet", "wary, determined, a vast industrial city at night"],
    [("Theme A", 40000, "a pulsing synth bass ostinato and soft low drums set a walking pace; low strings hold dark D minor chords; a clarinet plays a slow stepwise melody of long notes, wary and determined"),
     ("Theme B", 45000, "the same pulse continues; a French horn takes the melody lower and broader while violas answer in short phrases; the chords turn warmer for a moment, then darken"),
     ("Bridge", 40000, "the pulse thins to bass and soft percussion; pizzicato strings and a muted trumpet trade short phrases; quiet tension"),
     ("Theme A again", 40000, "the opening returns exactly: pulsing synth bass, soft low drums, low strings and the slow clarinet melody as at the start, continuing with no ending")])
MUSIC_PLANS.update({("field", 8): _R9_FIELD, ("field", 9): _R9_FIELD})
MUSIC["battle"].update(target=76.0, search=[50.0, 70.0], tol=0.06, kbps=224)
MUSIC["boss"].update(kbps=224)
