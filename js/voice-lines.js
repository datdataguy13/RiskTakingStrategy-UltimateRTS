// Voice script: what each faction's troops say. Edit freely. Lines are read aloud by the browser's speech
// synthesis, so keep them short and spell things the way they should sound.
//
//   select / move / attack   added to the faction's plain lines in data.js; one is picked at random on each order
//   annoyed                  you keep clicking the same units: spoken in order, one more line per click
//   promote                  one of your units becomes a Veteran or Elite
//   launch / incoming        you fire your superweapon / an enemy fires one
//   idle                     Workers have been standing around
//   broke / dry / hungry     not enough cash / oil / food for what you asked for
(function () {
  'use strict';
  const R = window.RTS;

  const SCRIPT = {
    // Liberty: over-equipped, over-budgeted, talks like a slide deck
    liberty: {
      select: ['Per the briefing deck, I am ready.', 'Let us circle back on that, sir.', 'Fully equipped. Over equipped, honestly.'],
      move: ['Relocating assets.', 'On it. Billing by the hour.', 'GPS says this way.'],
      attack: ['This one is going in the slideshow.', 'Bringing the whole budget.', 'Deploying expensive solutions.'],
      annoyed: ['Yes?', 'Still here, sir.', 'Sir, clicking me does not make me faster.', 'I am going to have to loop in H R.',
        'I have a twelve million dollar targeting computer, and you are poking it.', 'Okay. That is my eye. That is my actual eye.'],
      promote: ['A promotion! Does it come with a raise? It does not.', 'Veteran status. I get a parking space now.', 'Finally, a corner office. It is a tank.'],
      launch: ['Orbital Lance away. Somebody is having a very precise bad day.', 'Space laser authorized. Legal said it was fine.'],
      incoming: ['Is that a superweapon? I would like to speak to a manager.', 'Incoming! Everyone look busy!'],
      idle: ['Our workers are on break. Again.', 'Commander, the workers are holding a meeting about holding meetings.', 'Idle workers. Shall I book them a team building retreat?'],
      broke: ['We are out of cash. Have you tried a bake sale?', 'The budget is empty, sir. Even the coffee fund.'],
      dry: ['Tanks run on oil, Commander, not hopes and dreams.', 'No oil. The drones are threatening to unionize.'],
      hungry: ['The troops are hungry. Somebody ate the last ration pack.', 'We need more farms, sir. The snack budget is gone.']
    },
    // Iron Bear: deadpan, unshakeable, takes everything very seriously
    bear: {
      select: ['The tank is fine. The tank is always fine.', 'I was resting. I am now not resting.', 'Speak, and it will be loud.'],
      move: ['Moving. Do not rush the tank.', 'We will arrive. Eventually.', 'Slowly, but surely.'],
      attack: ['Time for the big gun.', 'They will not enjoy this.', 'Making a loud noise now.'],
      annoyed: ['Yes.', 'Still yes.', 'Commander. I am a tank. Tanks do not need encouragement.', 'You click. I wait. Very productive.',
        'I will remember this.', 'Every click adds one ton to my grudge.'],
      promote: ['Veteran. I will celebrate by remaining serious.', 'A promotion. I will now frown with authority.', 'The medal is heavy. Good.'],
      launch: ['Tsar Missile away. Forecast: crater.', 'Big rocket goes up. Enemy base goes away.'],
      incoming: ['A superweapon. I am not worried. I am a tank.', 'Incoming. Dig a hole. A bigger hole.'],
      idle: ['The workers are standing still. Very artistic. Very useless.', 'Commander, the workers are staring at the ore. The ore is staring back.'],
      broke: ['No money. We are poor, but we are proud.', 'The treasury is empty. It echoes.'],
      dry: ['No oil. The tank is now a very heavy chair.', 'The oil is gone. Shall we push the tanks ourselves?'],
      hungry: ['The soldiers are hungry. Build farms, or I eat the tank.', 'No food. Morale is soup. There is no soup.']
    },
    // People's Vanguard: cheerful, endless, slightly too aware they are cheap
    vanguard: {
      select: ['Hello! It is us! All of us!', 'We are ready! Probably!', 'New recruits, reporting! Again!'],
      move: ['We go! Together! Mostly!', 'Running! Running is cardio!', 'Following the guy in front!'],
      attack: ['There are more of us than bullets! Probably!', 'Charge! Someone has to go first! Not me!', 'For the people! And for snacks!'],
      annoyed: ['We serve!', 'Still serving!', 'We are many, but we are also busy!', 'Comrade, please, we are trying to fight!',
        'Is this the training? We love training!', 'Okay, Steve is crying now. Are you happy?'],
      promote: ['A promotion! Mom will be so proud! Mom is also in this army!', 'Veteran! I survived more than a week! A record!', 'Elite! I get a helmet that fits now!'],
      launch: ['Rocket Storm! So many rockets! We counted! We lost count!', 'Look at them go! Like fireworks, but rude!'],
      incoming: ['Big thing coming! Everyone scatter! Not toward me!', 'Superweapon! Remember the drill! What is the drill?'],
      idle: ['The laborers are just standing there! Is it lunch?', 'Idle workers! They say they are thinking about the revolution.'],
      broke: ['No money! We accept payment in potatoes!', 'The treasury is empty! We checked under the cushions!'],
      dry: ['No oil! The truck runs on enthusiasm now! It does not run!', 'Out of oil! We can push! We are many!'],
      hungry: ['We are hungry! There are a lot of us! Build farms!', 'No food! Someone ate the last potato! It was Steve!']
    },
    // Jade Dragon: relentlessly efficient bureaucracy, every order needs a form
    dragon: {
      select: ['Your request has been received.', 'Form submitted. Awaiting orders.', 'The committee is listening.'],
      move: ['Advance approved, in triplicate.', 'Relocation permit granted.', 'Moving, per regulation seven.'],
      attack: ['Engagement form filed. Commencing fire.', 'Explosion quota not yet met.', 'The paperwork says they lose.'],
      annoyed: ['Reporting.', 'Reporting again.', 'Your request has been logged.', 'Your request has been logged. Twice.',
        'Please take a number, Commander.', 'Your clicks have been forwarded to the complaints department. It is also me.'],
      promote: ['Promotion approved. Please sign here, here, and here.', 'Veteran status granted. The form was forty pages.', 'Elite. My new title is longer than my rifle.'],
      launch: ['Firestorm authorized. Please stand behind the yellow line.', 'Firestorm launched. Fire quota: exceeded.'],
      incoming: ['Enemy superweapon. Please evacuate in an orderly fashion.', 'Incoming strike. File your panic on the appropriate form.'],
      idle: ['The construction crew is idle. They are waiting for a permit.', 'Idle workers detected. Productivity report: concerning.'],
      broke: ['Funds depleted. Please submit a budget request. It will take six months.', 'The treasury is empty. Accounting is very upset.'],
      dry: ['Oil depleted. The tanks have filed a grievance.', 'No oil. Production is paused pending review.'],
      hungry: ['Food supply insufficient. Please build more farms, per the five minute plan.', 'The troops are hungry. The cafeteria form was not approved.']
    }
  };

  for (const [f, groups] of Object.entries(SCRIPT)) {
    const v = R.FACTIONS[f] && R.FACTIONS[f].voice;
    if (!v) continue;
    for (const [k, lines] of Object.entries(groups)) v[k] = (v[k] || []).concat(lines);
  }
})();
