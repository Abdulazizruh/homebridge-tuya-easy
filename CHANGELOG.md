# Changelog

Versions follow [Semantic Versioning](https://semver.org/). Releases are published under the npm tag `latest`; pre-releases under `beta`.

## 1.5.14

A change asked for in the Homebridge review (homebridge/plugins#1418), correcting a side effect of 1.5.13.

- **A curtain that tells its position is "No Response" when the position is not known, never open or closed.** In 1.5.13 a position that was not known (the device offline, or its position not given yet in this run) was read as 0, so Apple Home showed the curtain as open, or as closed with "Reversed" ticked. Now that read goes through as "No Response". The same holds for a curtain with only a target that never gave a value.

**بالعربية**

تعديل طلبته مراجعة Homebridge (homebridge/plugins#1418)، يصحح أثرًا جانبيًا لإصدار 1.5.13.

- **الستارة التي ترسل موضعها تظهر «لا يستجيب» إذا لم يُعرف الموضع، ولا تظهر مفتوحة أو مغلقة.** في 1.5.13 كان الموضع غير المعروف (الجهاز غير متصل، أو لم يرسل موضعه بعد في هذا التشغيل) يُقرأ 0، فيظهرها Apple Home مفتوحة، أو مغلقة إذا كان خيار «معكوس» مفعّلًا. الآن تمر هذه القراءة «لا يستجيب». وكذلك الستارة التي لها موضع مطلوب فقط ولم ترسل قيمة أبدًا.

## 1.5.13

A change asked for in the Homebridge review (homebridge/plugins#1418).

- **A curtain or shutter that tells no position no longer shows "closed" while it is open.** The position Apple Home had asked for was kept before the command was sent, kept when the command failed, and won over what the device reported later: closed in Apple Home and then opened with the wall switch, it stayed "closed". Now the asked position is kept only once the command worked, and is dropped when the device reports another command; the device's own last report (open or close) is shown after that. When the position was never known in this run, Apple Home is told the device is not responding, as for a garage door, and Matter is told the position is not known, instead of a made-up "closed".

**بالعربية**

تعديل طلبته مراجعة Homebridge (homebridge/plugins#1418).

- **الستارة أو الشتر الذي لا يرسل موضعه لم يعد يظهر «مغلقًا» وهو مفتوح.** كان الموضع الذي طلبه Apple Home يُحفظ قبل إرسال الأمر، ويبقى إذا فشل الأمر، ويغلب ما يرسله الجهاز بعد ذلك: فإذا أُغلق من Apple Home ثم فُتح من مفتاح الجدار يبقى «مغلقًا». الآن لا يُحفظ الموضع المطلوب إلا بعد نجاح الأمر، ويُترك إذا أرسل الجهاز أمرًا آخر، فيظهر آخر ما أرسله الجهاز نفسه (فتح أو إغلاق). وإذا لم يُعرف الموضع أبدًا في هذا التشغيل يُقال لـ Apple Home إن الجهاز لا يستجيب، كما في باب المرآب، ويُقال لـ Matter إن الموضع غير معروف، بدل «مغلق» غير حقيقي.

## 1.5.12

Three fixes found while checking 1.5.11 before the Homebridge review (homebridge/plugins#1418).

- **A command overtaken by a newer one is never sent again.** In hybrid mode, when a command (say "on") did not get an answer at home in time, it was sent again through the cloud. If a newer command for the same thing ("off") had gone through at home meanwhile, the old "on" won and the device stayed on. Each command is now numbered per data point: one that a newer command has overtaken is left out of the cloud fallback, and a late answer to it is not shown over the newer one. A command that touches several data points still sends the ones no newer command took.
- **A sensor waits for its own first value.** Until now, once the device had given any value in this run, a reading it had not given yet (a temperature, a contact, a leak) was answered from the values kept from when the devices were brought: a plug whose switch was heard first could show an old temperature. Each such reading now waits for its own first value; until then Apple Home is told the sensor is not responding, and Matter is told nothing for it. Switches and settings are not held back, and commands still work at once. A battery level is not held back either, since many sensors tell it only every few hours.
- **Over Matter, power is "not known" before the first reading.** Power, voltage and current were shown as 0 until the plug's first report. They are now sent as not known until a real reading comes. The energy total is unchanged: it is the plug's own count, kept across restarts.

**بالعربية**

ثلاثة إصلاحات ظهرت عند فحص 1.5.11 قبل مراجعة Homebridge (homebridge/plugins#1418).

- **الأمر الذي سبقه أمر أحدث لا يُرسل مرة أخرى.** في الوضع الهجين، إذا لم يصل رد على أمر (مثل «تشغيل») في المنزل في وقته، كان يُرسل مرة أخرى عبر السحابة. فإذا نجح في الأثناء أمر أحدث للشيء نفسه («إطفاء»)، يغلب الأمر القديم ويبقى الجهاز يعمل. الآن يُرقَّم كل أمر لكل نقطة بيانات: الأمر الذي سبقه أمر أحدث يُترك ولا يُرسل عبر السحابة، ولا يُعرض رده المتأخر فوق الأمر الأحدث. والأمر الذي يشمل عدة نقاط يُرسل منها ما لم يأخذه أمر أحدث.
- **كل حساس ينتظر أول قيمة له.** كانت الإضافة، بمجرد أن يرسل الجهاز أي قيمة في هذا التشغيل، تجيب عن قراءة لم تصل بعد (حرارة، باب، تسرب) من القيم المحفوظة منذ إحضار الأجهزة: فالمقبس الذي وصل مفتاحه أولًا قد يظهر بحرارة قديمة. الآن تنتظر كل قراءة من هذا النوع أول قيمة لها؛ وحتى تصل يُقال لـ Apple Home إن الحساس لا يستجيب، ولا يُرسل لـ Matter شيء عنه. المفاتيح والإعدادات لا تُحجب، والأوامر تعمل فورًا. ولا يُحجب مستوى البطارية، لأن أجهزة كثيرة ترسله كل بضع ساعات.
- **عبر Matter تظهر القدرة «غير معروفة» قبل أول قراءة.** كانت القدرة والجهد والتيار تظهر 0 حتى أول تقرير من المقبس. الآن تُرسل «غير معروفة» حتى تصل قراءة حقيقية. ومجموع الطاقة لم يتغير: هو عدّ المقبس نفسه، محفوظ بين التشغيلات.

## 1.5.11

A change asked for in the Homebridge review (homebridge/plugins#1418), correcting a side effect of 1.5.10.

- **Over Matter, a device is registered at once again; only its sensor's value waits.** In 1.5.10 a device with a switch and a sensor was registered over Matter only once every sensor had a value. After a restart, Homebridge had already put the saved accessory online without the plugin's handlers, so a command in that time was reported as done and lost: a plug with a temperature sensor could show "off" while it stayed on. Now the accessory is registered straight away, so a command works (or is refused as not reachable), and only the sensor's value is held back until it comes in this run.

**بالعربية**

تعديل طلبته مراجعة Homebridge (homebridge/plugins#1418)، يصحح أثرًا جانبيًا لإصدار 1.5.10.

- **عبر Matter يُسجَّل الجهاز فورًا من جديد، وتنتظر قيمة الحساس وحدها.** في 1.5.10 كان الجهاز الذي فيه مفتاح وحساس لا يُسجَّل عبر Matter إلا بعد أن تصل قيم كل حساساته. وبعد إعادة التشغيل يكون Homebridge قد أظهر الملحق المحفوظ بلا معالجات الإضافة، فالأمر في هذه المدة يُبلَّغ أنه تم ثم يضيع: فالمقبس الذي فيه حساس حرارة قد يظهر «مطفأ» وهو ما زال يعمل. الآن يُسجَّل الملحق في الحال، فيعمل الأمر (أو يُرفض بأن الجهاز لا يُصل إليه)، ولا تُحجب إلا قيمة الحساس حتى تصل في هذا التشغيل.

## 1.5.10

Changes asked for in the Homebridge review (homebridge/plugins#1418).

- **Nothing old is told as present.** Until the device or the cloud has given its values in this run, Apple Home gets "No Response" and is sent nothing. Before, a device opened again (a name or an option saved) could first show what it was when the devices were brought: a plug that is off could be sent as on and then off, and an automation could run. A command still works in that moment.
- **Over Matter, a sensor waits for its first real value.** A contact, leak, motion, temperature or humidity sensor is taken over Matter only once its value has come in this run. Before, it could be sent as "closed" or "no leak" first.
- **"Outlet In Use" answers again when its device is back.** An outlet kept while its device could not be reached no longer stays "No Response" until a restart.

**بالعربية**

تعديلات طلبتها مراجعة Homebridge (homebridge/plugins#1418).

- **لا تُعرض قيمة قديمة على أنها الحالية.** حتى يرسل الجهاز أو السحابة قيمه في هذا التشغيل، يظهر في تطبيق المنزل «لا يستجيب» ولا يُرسل إليه شيء. كان الجهاز إذا فُتح من جديد (بعد حفظ اسم أو خيار) قد يعرض أولًا حالته وقت إحضار الأجهزة: فالمقبس المطفأ قد يُرسل مشغّلًا ثم مطفأً، فتعمل أتمتة. والأوامر تعمل في هذه اللحظة كالعادة.
- **عبر Matter ينتظر الحساس أول قيمة حقيقية.** حساسات الباب والتسرب والحركة والحرارة والرطوبة لا تُعرض عبر Matter إلا بعد أن تصل قيمتها في هذا التشغيل. كانت قد تُرسل أولًا «مغلق» أو «لا يوجد تسرب».
- **«المقبس قيد الاستخدام» يجيب من جديد حين يعود جهازه.** المقبس الذي بقي محفوظًا وجهازه لا يُصل إليه لم يعد يبقى «لا يستجيب» حتى إعادة التشغيل.

## 1.5.9

One more change asked for in the Homebridge review (homebridge/plugins#1418).

- **A cloud device opened again shows its present state.** Saving a name or an option opens the device again. A device reached through the cloud now starts from the last values the cloud gave, and its present state is asked for at once. Before, it could show the value from when the devices were brought, weeks old: an open door could show as closed until the device reported again.
- Nothing changes for devices on the home network, in Apple Home or over Matter.

**بالعربية**

تعديل آخر طلبته مراجعة Homebridge (homebridge/plugins#1418).

- **الجهاز السحابي إذا فُتح من جديد يعرض حالته الحالية.** حفظ اسم أو خيار يفتح الجهاز من جديد. والجهاز الذي يصل عبر السحابة صار يبدأ من آخر قيم أرسلتها السحابة، وتُطلب حالته الحالية في الحال. كان من قبل قد يعرض القيمة التي كانت وقت إحضار الأجهزة، وقد تكون قبل أسابيع، فقد يظهر الباب المفتوح مغلقًا حتى يرسل الجهاز حالته من جديد.
- لا يتغير شيء للأجهزة على الشبكة المنزلية، ولا في تطبيق المنزل، ولا عبر Matter.

## 1.5.8

1.5.7 never reached npm: a test that was too quick for the release runner stopped it. 1.5.8 is 1.5.7 with that test made to wait.

Changes asked for in the Homebridge review (homebridge/plugins#1418).

- **Accessories are kept until you remove them.** When the account link ends, or the cloud is no longer chosen, a device that needs the cloud stays in Apple Home and shows "No Response". Before, it and the devices behind a hub were removed. The same holds over Matter. An accessory leaves only when its device is taken out of the settings or switched off there.
- **A passing failure at Tuya is not saved as a device without functions.** When the devices are brought, each detail is asked up to three times. If Tuya still does not answer, the details kept from before stay. A device brought for the first time without them is marked "Details missing: bring the devices again" and is not treated as cloud only.
- **An unknown state is not shown as a safe one.** A garage door, or a contact, leak, smoke, CO or CO2 sensor, whose state neither the device nor the account has given yet shows "No Response" instead of "closed" or "no leak".
- Nothing changes for devices that work now, on the home network, in Apple Home or over Matter.

**بالعربية**

لم يصل 1.5.7 إلى npm، لأن اختبارًا كان أسرع مما يحتمله جهاز النشر فأوقفه. والإصدار 1.5.8 هو 1.5.7 نفسه بعد أن صار ذلك الاختبار ينتظر.

تعديلات طلبتها مراجعة Homebridge (homebridge/plugins#1418).

- **تبقى الملحقات حتى تحذفها أنت.** إذا انتهى ربط الحساب، أو أُلغي اختيار السحابة، يبقى الجهاز الذي يحتاج السحابة في تطبيق المنزل ويظهر «لا يستجيب». كان يُحذف من قبل، ومعه الأجهزة التي خلف موزّع. ويسري هذا على Matter أيضًا. ولا يخرج الملحق إلا إذا حُذف جهازه من الإعدادات أو أُوقف فيها.
- **لا يُحفظ عطل عابر في Tuya على أنه جهاز بلا وظائف.** عند إحضار الأجهزة يُطلب كل تفصيل حتى ثلاث مرات. وإذا لم تجب Tuya بقيت التفاصيل المحفوظة من قبل. والجهاز الذي يُحضر أول مرة بلا تفاصيله يُعلَّم بعبارة «تنقصه تفاصيل: أحضر الأجهزة مرة أخرى»، ولا يُعامل على أنه سحابي فقط.
- **لا تُعرض الحالة المجهولة على أنها آمنة.** باب المرآب، وحساسات الباب والتسرب والدخان وأول أكسيد الكربون وثاني أكسيد الكربون، إذا لم يرسل الجهاز ولا الحساب حالتها بعد، تظهر «لا يستجيب» بدل «مغلق» أو «لا يوجد تسرب».
- لا يتغير شيء للأجهزة التي تعمل الآن، لا على الشبكة المنزلية ولا في تطبيق المنزل ولا عبر Matter.

## 1.5.6

One more star projector: product 4sgpxbypfkfiveru (Smart-Star-Projector), reported and tested on a real device by andrew-snape (#3).

- Known star projectors are now recognised by product alone, whatever category the account gives them. This one is in category `xktyd`, so it was missed before.
- Other devices in that category stay as they were.

**بالعربية**

عارض نجوم آخر: المنتج 4sgpxbypfkfiveru (Smart-Star-Projector)، أبلغ عنه andrew-snape وجرّبه على جهاز حقيقي (#3).

- صارت عارضات النجوم المعروفة تُعرف من رقم المنتج وحده، أيًّا كانت الفئة التي يعطيها الحساب. وهذا العارض فئته `xktyd`، فلم يكن يُعرف من قبل.
- بقية الأجهزة في هذه الفئة تبقى كما كانت.

## 1.5.5

Star projectors (galaxy lamps): the lasers and the star rotation now show in Apple Home. Marked as a trial.

- **Why.** The Tuya account lists only the projector's light. Its lasers and rotation are on data points the account does not describe, so they were missing.
- **Now.** A known projector shows three parts: **Background** (a colour light), **Laser** (a light with its brightness) and **Rotation** (a fan whose speed is the rotation speed). The fan's switch is the projector's own power, since the stars turn whenever it is on. A light shows on only while the projector is on, and switching one on switches the projector on.
- **Known models.** The data points are those of the layout Home Assistant's Tuya Local names moes_star_projector, checked against a real device's values. Other projectors keep showing as a light. A report for support (with `heardNotListed`, since 1.5.4) is enough to add another model.
- The one light this projector showed before is replaced by the three parts. Over Matter they appear the same way.

**بالعربية**

عارض النجوم (Galaxy): صار الليزر ودوران النجوم يظهران في تطبيق المنزل، بوصف «تجريبي».

- **السبب.** حساب Tuya يذكر إضاءة العارض وحدها. أما الليزر والدوران فعلى نقاط لا يذكرها الحساب، فكانا لا يظهران.
- **الآن.** العارض المعروف يظهر بثلاثة أجزاء: **Background** (ضوء ملون)، و**Laser** (ضوء بشدته)، و**Rotation** (مروحة سرعتها سرعة الدوران). ومفتاح المروحة هو تشغيل العارض نفسه، لأن النجوم تدور ما دام يعمل. ويظهر كل ضوء مشتغلًا فقط والعارض يعمل، وتشغيل أي ضوء يشغّل العارض.
- **الطرازات المعروفة.** النقاط هي نقاط التخطيط الذي يسميه Tuya Local في Home Assistant باسم moes_star_projector، وطابقناها على قيم جهاز حقيقي. أما بقية العارضات فتبقى ضوءًا كما كانت. ويكفي تقرير الدعم (مع `heardNotListed` منذ 1.5.4) لإضافة طراز آخر.
- الضوء الواحد الذي كان يظهر لهذا العارض تحل محله الأجزاء الثلاثة، وتظهر بالطريقة نفسها عبر Matter.

## 1.5.4

The report for support now lists what a device sends on the home network that its account does not describe.

- **Why.** Some devices, a star projector for one, have parts the Tuya account leaves out (its lasers, its rotation). The plugin could not see them, so a report could not show what to add.
- **Now.** While Homebridge runs, the report shows these data points under `heardNotListed`, by number, with their last value. A text value is given by its length only. Make the report after the device has been used for a while, so it has sent everything.
- Nothing changes on the home network, in Apple Home, over Matter or in the settings.

**بالعربية**

صار تقرير الدعم يذكر ما يرسله الجهاز على الشبكة المنزلية مما لا يذكره حسابه.

- **السبب.** بعض الأجهزة، مثل عارض النجوم، فيها أجزاء لا يذكرها حساب Tuya (الليزر والدوران). فلم تكن الإضافة تراها، ولم يكن التقرير يبيّن ما يلزم إضافته.
- **الآن.** أثناء عمل Homebridge يعرض التقرير هذه النقاط تحت `heardNotListed`، برقمها وآخر قيمة لها. والقيمة النصية تُذكر بطولها فقط. أنشئ التقرير بعد استعمال الجهاز مدة، حتى يكون قد أرسل كل نقاطه.
- لا يتغير شيء على الشبكة المنزلية ولا في تطبيق المنزل ولا عبر Matter ولا في الإعدادات.

## 1.5.3

The cloud could stop with "token is expired" and stay stopped until Homebridge was restarted.

- **What happened.** Three parts of the plugin use the same account link: the cloud connection, the check that fetches a key a device changed, and the settings page. When one of them renewed the link's tokens, the others kept the old ones, which the account no longer takes. The cloud connection then failed at every try, and a device reached only through the cloud showed "No Response".
- **Now.** Before renewing, each part takes the tokens kept by another part when they are newer. When the account refuses a token that looked valid, the kept tokens are taken, or renewed once, and the request is asked again. A link that has really ended is still reported once, with no loop.
- Nothing changes on the home network, in Apple Home, over Matter or in the settings.

**بالعربية**

قد تتوقف السحابة برسالة «token is expired» وتبقى متوقفة حتى إعادة تشغيل Homebridge.

- **ما كان يحدث.** ثلاثة أجزاء في الإضافة تستعمل ربط الحساب نفسه: اتصال السحابة، وفحص جلب مفتاح الجهاز إذا تغيّر، وصفحة الإعدادات. وحين يجدّد أحدها رموز الربط يبقى الآخران على الرموز القديمة التي لم يعد الحساب يقبلها. فيفشل اتصال السحابة في كل محاولة، ويظهر الجهاز الذي لا يصل إلا عبر السحابة «لا توجد استجابة».
- **الآن.** قبل التجديد يأخذ كل جزء الرموز المحفوظة إذا جدّدها جزء آخر بعده. وإذا رفض الحساب رمزًا بدا صالحًا تُؤخذ الرموز المحفوظة أو يُجدَّد مرة واحدة، ثم يُعاد الطلب. والربط المنتهي فعلًا يُبلَّغ عنه مرة واحدة دون تكرار.
- لا يتغير شيء على الشبكة المنزلية ولا في تطبيق المنزل ولا عبر Matter ولا في الإعدادات.

## 1.5.2

Tidying of 1.5.1. **Nothing changes in Homebridge, in Apple Home, over Matter or in the settings.**

- **One file for desktop apps.** Everything that serves desktop apps running Homebridge with this plugin (the Easy Bridge app, for one) is now in `src/hostControl.js`, started by a single line. Outside such an app it does nothing. It opens no connection, writes no file and writes nothing to the log.
- **The README explains it** in a short section, "Integration with desktop apps".

**بالعربية**

ترتيب لما في 1.5.1. **ولا يتغير شيء في Homebridge ولا في تطبيق المنزل ولا عبر Matter ولا في الإعدادات.**

- **ملف واحد لتطبيقات سطح المكتب.** كل ما يخدم تطبيقات سطح المكتب التي تشغّل Homebridge والإضافة داخلها (مثل تطبيق Easy Bridge) صار في `src/hostControl.js`، ويبدأ بسطر واحد. وخارج هذه التطبيقات لا يعمل شيئًا. ولا يفتح اتصالًا، ولا يكتب ملفًا، ولا يكتب شيئًا في السجل.
- **ملف README يشرحه** في قسم قصير بعنوان «التكامل مع تطبيقات سطح المكتب».

## 1.5.1

1.5.0 was not published to npm (its release stopped at a test before publishing); 1.5.1 carries the same changes.

For the **Easy Bridge** desktop app, which runs Homebridge with this plugin inside it. **In Homebridge nothing changes**: not the devices, not Apple Home, not the settings.

- **Every function of every device, in the app.** The app is given each device with all it can do: its switches, sockets and USB ports, the light's brightness, warmth and colour, the air conditioner's mode, temperature, fan and swing, and the device's own settings that Apple Home does not show (child lock, what it does when power returns, indicator light, timer, auto-off and its time), with its power, voltage and current. An infrared remote shows the buttons it was taught. Each function says whether it is shown in Apple Home now.
- **The same way as Apple Home.** A command from the app goes through the device's open connection, as one from Apple Home does. No connection is opened for it, to the device or to the cloud, and a device on the home network stays on its one local connection. The list is read from what the plugin already holds: the device is not asked again for it.
- **Only inside the app.** The plugin offers this only where the app has made itself known in the same process. Without it, nothing is built and nothing is listened to.
- **Matter.** Nothing changes for Matter users: the same devices, parts and names over Matter, and a command from a Matter controller still goes through the same path as one from Apple Home. Inside the app, a change made there shows over Matter as it does in Apple Home, since both follow the device.

**بالعربية**

الإصدار 1.5.0 لم يُنشر على npm (توقف تشغيل نشره عند اختبار قبل النشر)، والإصدار 1.5.1 يحمل التغييرات نفسها.

لتطبيق سطح المكتب **Easy Bridge** الذي يشغّل Homebridge والإضافة داخله. **وفي Homebridge لا يتغيّر شيء**: الأجهزة وتطبيق المنزل والإعدادات كما هي.

- **كل وظائف كل جهاز في التطبيق.** يتسلّم التطبيق كل جهاز بكل ما يستطيعه: مفاتيحه وأجزاء المقبس ومنافذ USB، وسطوع الإضاءة ودرجة لونها ولونها، ووضع المكيّف وحرارته ومروحته وتأرجحه، وإعدادات الجهاز التي لا يعرضها تطبيق المنزل (قفل الأطفال، وحالته بعد عودة الكهرباء، ومؤشر الضوء، والعد التنازلي، والإطفاء التلقائي ومدته)، مع الاستهلاك والجهد والتيار. وجهاز الأشعة تحت الحمراء يعرض الأزرار التي تعلّمها. وكل وظيفة تذكر هل هي ظاهرة في تطبيق المنزل الآن.
- **بالطريق نفسه الذي يسلكه تطبيق المنزل.** الأمر من التطبيق يمر عبر اتصال الجهاز المفتوح، كأمر تطبيق المنزل. لا يُفتح له اتصال بالجهاز ولا بالسحابة، والجهاز المحلي يبقى على اتصاله المحلي الوحيد. والقائمة تُقرأ مما تحفظه الإضافة، دون سؤال الجهاز من جديد.
- **داخل التطبيق فقط.** تقدّم الإضافة هذا فقط حين يعرّف التطبيق بنفسه في العملية نفسها. وبدونه لا يُبنى شيء ولا يُستمع لشيء.
- **Matter.** لا يتغير شيء لمستخدمي Matter: الأجهزة وأجزاؤها وأسماؤها عبر Matter كما هي، والأمر من وحدة تحكم Matter يمر بالمسار نفسه الذي يمر به أمر تطبيق المنزل. وداخل التطبيق، التغيير الذي يُجرى منه يظهر عبر Matter كما يظهر في تطبيق المنزل، لأن الاثنين يتبعان حالة الجهاز.

## 1.4.2

The settings page did not open on Windows, or when the folder Homebridge is installed in has a space in its name.

- **What happened.** The settings server stopped as it started (`ENOENT`), so the page stayed empty and the account could not be linked.
- **Why.** The server read its own location in a form where a space is written `%20` and a Windows drive begins with a slash, and no such folder exists.
- **Now.** The location is read as the system writes it. Nothing else changes, and nothing changes on a system where the page already opened.

**بالعربية**

صفحة الإعدادات لم تكن تفتح على Windows، ولا عند وجود مسافة في اسم المجلد المثبَّت فيه Homebridge.

- **ما كان يحدث.** خادم الإعدادات يتوقف عند بدئه (`ENOENT`)، فتبقى الصفحة فارغة ويتعذر ربط الحساب.
- **السبب.** الخادم كان يقرأ موقعه بصيغة تُكتب فيها المسافة `%20` ويبدأ فيها قرص Windows بشرطة مائلة، ومجلد بهذا الاسم غير موجود.
- **الآن.** يُقرأ الموقع كما يكتبه النظام. وما عدا ذلك باقٍ كما هو، والنظام الذي كانت الصفحة تفتح عليه لن يتغير فيه شيء.

## 1.4.1

A device drawn in the Home app by the wrong part (a switch or a sensor in place of what it is).

- **Why it happens.** The Home app draws an accessory by its lowest-numbered part, not by the one marked primary, and Homebridge numbers a part when it is first made and keeps the number. A main part made after the others (unticked and ticked again in the options, or of a kind that changed between versions) left the accessory drawn by another part.
- **Found by itself.** Once the bridge has numbered the parts, such a device is said once in the log and listed on the settings page, above "Refresh the Home app".
- **Put right only when you press that button.** The device's other parts are made anew, so the main part comes first. What stays: the accessory, its room and its name, and its main part as it is. What goes, for those devices only: a name typed in the Home app for one of the other parts, and an automation using one. The card lists both before you press. Over Matter the device stays the same accessory.
- **Not again.** In a new accessory the main part is made first, and it is marked primary on every accessory.

**بالعربية**

جهاز يرسمه تطبيق المنزل بجزء غير جزئه الرئيس (مفتاح أو حساس بدل ما هو عليه).

- **السبب.** تطبيق المنزل يرسم الملحق بجزئه صاحب أصغر رقم، وليس بالجزء المعلَّم رئيسًا، و Homebridge يرقّم الجزء عند أول إنشاء له ويحفظ الرقم. الجزء الرئيس الذي أُنشئ بعد بقية الأجزاء (أُلغي ثم فُعّل من الخيارات، أو تغيّر نوعه بين إصدارين) يترك الملحق مرسومًا بجزء آخر.
- **يُكتشف وحده.** بعد أن يرقّم الجسر الأجزاء، يُذكر الجهاز مرة واحدة في السجل ويُعرض في صفحة الإعدادات فوق زر «حدّث تطبيق المنزل».
- **يُعالج عند ضغط الزر فقط.** تُنشأ أجزاء الجهاز الأخرى من جديد، فيصير الجزء الرئيس أولها. ما يبقى: الملحق وغرفته واسمه، وجزؤه الرئيس كما هو. ما يذهب، لتلك الأجهزة فقط: اسم كتبته في تطبيق المنزل لأحد الأجزاء الأخرى، والأتمتة التي تستعمل أحدها. والبطاقة تذكر الاثنين قبل الضغط. وعبر Matter يبقى الجهاز الملحق نفسه.
- **حتى لا يتكرر.** في الملحق الجديد يُنشأ الجزء الرئيس أولًا، ويُعلَّم رئيسًا في كل ملحق.

## 1.4.0

Three additions, all as a **trial**: they follow how these devices are known to work and have not been confirmed on real ones yet. Nothing changes for the devices you already have.

- **Adaptive Lighting.** A bulb whose warmth can change has a new tick in its options. Once ticked, Apple Home offers Adaptive Lighting in the light's own settings and moves its warmth through the day. HomeKit only.
- **Wireless buttons and scene switches.** Each key is a button in Apple Home: one press, two presses and a long press can each run a scene or an automation, with the battery level beside it. Over Matter each press is passed on too. These buttons sit behind a hub, so they need the cloud as a fallback.
- **Infrared remote hubs, taught from the settings page.** In the hub's options: type a name, press "Learn", point the original remote at the hub and press the button. Each button taught is a switch in Apple Home that sends the signal and goes back off; it can be tried or deleted from the same list. The signals are kept in this plugin's own folder. Over Matter each button is an accessory of its own, so one taught later is simply added.

**بالعربية**

ثلاث إضافات، كلها **تجريبية**: مبنية على الطريقة المعروفة لعمل هذه الأجهزة ولم تُؤكَّد بعد على أجهزة حقيقية. ولا يتغير شيء في أجهزتك الحالية.

- **Adaptive Lighting.** المصباح الذي يتغير دفؤه صار له خيار جديد في خياراته. بعد تفعيله يعرض تطبيق المنزل Adaptive Lighting داخل إعدادات المصباح، ويحرّك دفء الضوء خلال اليوم. عبر HomeKit فقط.
- **الأزرار اللاسلكية ومفاتيح المشاهد.** كل مفتاح يظهر زرًّا في تطبيق المنزل: الضغطة والضغطتان والضغطة الطويلة يشغّل كل منها مشهدًا أو أتمتة، ومعه نسبة البطارية. وعبر Matter تُنقل كل ضغطة أيضًا. هذه الأزرار خلف بوابة، فتحتاج السحابة احتياطًا.
- **ريموت الأشعة (IR)، يتعلّم من صفحة الإعدادات.** في خيارات الجهاز: اكتب الاسم واضغط «تعلّم»، ثم وجّه الريموت الأصلي إليه واضغط الزر. كل زر تعلّمه يظهر في تطبيق المنزل مفتاحًا يرسل الأمر ثم يعود مطفأً، ويُختبر أو يُحذف من القائمة نفسها. الإشارات تُحفظ في مجلد البلقن وحده. وعبر Matter كل زر ملحق مستقل، فالزر الذي يُضاف لاحقًا يُضاف وحده.

## 1.3.0

A steadier link on the home network for a device with a weak Wi-Fi signal.

- **A late answer is waited for.** The link dropped a device whose answer to the keep-alive took more than 2 seconds, and gave up opening a connection after 5. On a weak signal that happened again and again: the device left the home network for a moment (and, with the cloud as a fallback, went through the cloud) although it was still there. The link now waits up to 8 seconds for that answer and up to 15 to connect.
- **A command is as quick as before:** it is still given up after 5 seconds on the home network, and with the cloud as a fallback it goes that way at once.
- A device that is really gone is noticed a few seconds later than before, for the same reason.

**بالعربية**

اتصال محلي أثبت للجهاز الذي إشارة Wi-Fi عنده ضعيفة.

- **الرد المتأخر يُنتظر.** كان الاتصال يُقطع إذا تأخر رد الجهاز على نبضة البقاء أكثر من ثانيتين، وتُترك محاولة فتح الاتصال بعد خمس ثوانٍ. مع الإشارة الضعيفة تكرر ذلك مرة بعد مرة: يخرج الجهاز من الشبكة المنزلية لحظة (ويمر عبر السحابة إن كانت احتياطًا) وهو ما زال موجودًا. صار الاتصال ينتظر الرد حتى 8 ثوانٍ، وفتح الاتصال حتى 15 ثانية.
- **الأمر بالسرعة نفسها:** ما زال يُترك بعد 5 ثوانٍ على الشبكة المنزلية، ومع السحابة احتياطًا يُرسل عبرها فورًا.
- الجهاز المنقطع فعلًا يُلاحَظ انقطاعه بعد ثوانٍ أكثر من السابق، للسبب نفسه.

## 1.2.9

- **The reason is explained once.** For a device that stays off the home network, the log gave the full explanation and advice every time it was mentioned. It is now given in full the first time; while the same problem lasts, later lines say it in a few words (for example "no connection at 192.168.0.133 (protocol 3.3): the device did not answer in time"). Once the device has been back on the home network, a new problem is explained in full again.

**بالعربية**

- **السبب يُشرح مرة واحدة.** للجهاز الذي يبقى خارج الشبكة المنزلية كان السجل يكرر الشرح الكامل والنصائح في كل مرة يُذكر فيها. صار الشرح الكامل يُكتب في المرة الأولى فقط، وما دامت المشكلة نفسها قائمة تُكتب الأسطر التالية مختصرة (مثل «no connection at 192.168.0.133 (protocol 3.3): the device did not answer in time»). وبعد عودة الجهاز إلى الشبكة المنزلية تُشرح أي مشكلة جديدة كاملة من جديد.

## 1.2.8

- **A device that stays on the cloud: the log says why.** In "local first, cloud as a fallback", a device that could not be reached on the home network was served through the cloud with no word on the cause. Now, once it has been there for a minute, one line says so and gives what the home network answered (the address tried, and whether the device refused, did not answer, or is not heard at all). Short hops stay unwritten.

**بالعربية**

- **الجهاز الذي يبقى على السحابة: السجل يذكر السبب.** في وضع «المحلي أولًا والسحابة احتياطًا» كان الجهاز الذي يتعذر الوصول إليه على الشبكة المنزلية يُخدَم عبر السحابة دون ذكر السبب. صار السجل يكتب سطرًا واحدًا بعد دقيقة من بقائه هناك، وفيه ما ردّت به الشبكة المنزلية (العنوان الذي جُرّب، وهل رفض الجهاز الاتصال أو لم يُجب أو لم يُسمع أصلًا). التنقلات القصيرة تبقى دون كتابة.

## 1.2.7

- **The log says when a device comes back to the home network after starting through the cloud.** A device that missed its first answer at start was written as "connected through the cloud", and its return a few seconds later was not written, so the log read as if it had stayed there. Now the line "now reached on the home network." follows. Short hops later on stay unwritten, as before.
- README: badges for Matter and HomeKit, the Homebridge Bridges card and the bridge page in Apple Home (where a second app is linked and the bridge is named), and a note that a bridge with Matter on takes a few seconds longer to start.

**بالعربية**

- **السجل يذكر عودة الجهاز إلى الشبكة المنزلية بعد أن بدأ عبر السحابة.** الجهاز الذي فاتته إجابته الأولى عند البدء كان يُكتب «connected through the cloud»، وعودته بعد ثوانٍ لم تكن تُكتب، فيبدو في السجل كأنه بقي على السحابة. صار يتبعه السطر «now reached on the home network.». التنقلات القصيرة بعد ذلك تبقى دون كتابة كما كانت.
- README: شارتان لـ Matter و HomeKit، وبطاقة Bridges في Homebridge، وصفحة الجسر في تطبيق المنزل (من حيث يُربط تطبيق ثانٍ ويُسمّى الجسر)، وملاحظة أن الجسر مع Matter يزيد بدؤه بضع ثوانٍ.

## 1.2.6

Closer keeping of the Matter side, after an outside review.

- **A value that did not go is sent again.** A state was marked as sent before the Matter server had taken it; when the server refused it once, it was not tried again until the value changed. It is now marked only once taken, and tried again a few times.
- **The last energy total is not left behind.** Energy totals are sent at most once a minute; one that arrived inside the minute waited for the next change, which may not come when the device stops drawing power. It is now sent when the minute ends.
- **Said before you save:** for a device whose parts are in one Matter accessory, the settings say that ticking or unticking a part adds the device again over Matter.
- **Linking a second app:** the Matter section of the settings and the README say how to add the same bridge to Google Home, Alexa or SmartThings after the first app.
- On the project's own checks, the Matter tests can no longer be skipped: no Matter server there is a failure.

**بالعربية**

ضبط أدق لجهة Matter، بعد مراجعة خارجية.

- **القيمة التي لم تُقبل تُرسل من جديد.** كانت الحالة تُسجَّل «مرسلة» قبل أن يقبلها خادم Matter، فإن رفضها مرة لم تُعَد المحاولة حتى تتغير القيمة. صارت تُسجَّل بعد قبولها فقط، وتُعاد المحاولة مرات معدودة.
- **آخر قراءة للاستهلاك تصل دائمًا.** الاستهلاك يُرسل مرة في الدقيقة على الأكثر، والقراءة التي تصل داخل الدقيقة كانت تنتظر تغييرًا تاليًا قد يتأخر إذا توقف الجهاز عن السحب. صارت تُرسل عند نهاية الدقيقة.
- **يُذكر قبل الحفظ:** للجهاز الذي أجزاؤه في ملحق Matter واحد، تذكر الإعدادات أن تفعيل جزء أو إلغاءه يضيف الجهاز من جديد عبر Matter.
- **ربط تطبيق ثانٍ:** قسم Matter في الإعدادات و README يشرحان إضافة الجسر نفسه إلى Google Home أو Alexa أو SmartThings بعد التطبيق الأول.
- في فحوصات المشروع نفسها لم يعد ممكنًا تجاوز اختبارات Matter: تعذّر تشغيل خادم Matter هناك يُعدّ فشلًا.

## 1.2.5

- The plugin's description (what Homebridge and npm show before installing) and the top of the README now say that devices are shown over HomeKit or Matter. No change in behaviour.

**بالعربية**

- وصف الإضافة (ما يعرضه Homebridge و npm قبل التثبيت) وأعلى README صارا يذكران أن الأجهزة تُعرض عبر HomeKit أو Matter. دون تغيير في السلوك.

## 1.2.4

- **How each device is shown, at a glance.** Where Matter is on for the bridge, every device in the list carries a small mark beside its state: HomeKit, HomeKit + Matter, or Matter.
- **A Matter card in each device's Options.** The choice of how the device is shown, the choice to hold its parts in one accessory, and a table of its parts saying for each one whether it is shown over Matter or through HomeKit only.

**بالعربية**

- **طريقة ربط كل جهاز بنظرة واحدة.** إذا كان Matter مفعّلًا للجسر، يحمل كل جهاز في القائمة وسمًا صغيرًا بجانب حالته: HomeKit، أو HomeKit + Matter، أو Matter.
- **بطاقة Matter في خيارات كل جهاز.** فيها طريقة ربط الجهاز، وخيار جمع أجزائه في ملحق واحد، وجدول بأجزائه يذكر لكل جزء هل يُعرض عبر Matter أم عبر HomeKit فقط.

## 1.2.3

A review after the Matter work.

- **No longer marked Trial:** the Inching switch, and the time left of a timer and of Inching. They have been in daily use. They are still shown only when ticked. Kinds of device not yet confirmed on real ones keep the mark.
- **Clearer with Matter:** time left carries a "HomeKit only" mark where Matter is on, and for a device shown over Matter alone the settings say it shows only as "Its own accessory" (it does, in HomeKit). The heading above a device's parts is "What is shown", since it is no longer HomeKit alone.
- **Shorter text** under the choice to hold a device's parts in one accessory; the rest is behind "What is this?".
- Tidying with no change in behaviour: three unused texts and one unused function removed, a misplaced comment moved.

**بالعربية**

مراجعة بعد أعمال Matter.

- **أُزيل وسم «تجريبي»** عن مفتاح Inching وعن الوقت الباقي للمؤقت ول Inching، فهي مستخدمة يوميًا. وتبقى تُعرض فقط عند تفعيلها. أنواع الأجهزة التي لم تتأكد على أجهزة حقيقية تحتفظ بالوسم.
- **أوضح مع Matter:** الوقت الباقي عليه وسم «HomeKit فقط» إذا كان Matter مفعّلًا، وللجهاز المعروض عبر Matter فقط تذكر الإعدادات أنه يظهر فقط إذا كان «ملحق مستقل» (ويظهر فعلًا في HomeKit). وعنوان أجزاء الجهاز صار «ما يُعرض»، لأنه لم يعد HomeKit وحده.
- **نص أقصر** تحت خيار جمع أجزاء الجهاز في ملحق واحد، والباقي خلف «ما هذا؟».
- ترتيب دون تغيير في السلوك: حذف ثلاثة نصوص ودالة واحدة غير مستخدمة، ونقل تعليق في غير موضعه.

## 1.2.2

- In a device's Options, the Inching switch and Inching's time left are next to each other; the timer no longer sits between them.

**بالعربية**

- في خيارات الجهاز، مفتاح Inching والوقت الباقي له صارا متجاورين، ولم يعد المؤقت يفصل بينهما.

## 1.2.1

- The choice "Over Matter, hold its parts in one accessory" was offered only for devices with several sockets or buttons. It is now offered for every device that is shown over Matter with more than one part, such as a plug whose Inching switch is shown with it.

**بالعربية**

- خيار «عبر Matter، اجمع أجزاءه في ملحق واحد» كان يظهر فقط للأجهزة ذات المقابس أو الأزرار المتعددة. صار يظهر لكل جهاز يُعرض عبر Matter بأكثر من جزء، مثل المقبس الذي يُعرض معه مفتاح Inching.

## 1.2.0

**Over Matter, a device with several parts is one accessory, as in HomeKit.**

- The trial of 1.1.3 worked in the Home app, so it is now how every device with several parts is shown over Matter: one accessory holding its parts (a socket with its USB ports, a switch with three buttons). The other app can still show them as separate tiles.
- Each device has its own choice in its Options, under "Shown through": **Over Matter, hold its parts in one accessory**. Untick it and each part is its own accessory, with its own room.
- **Once, after updating:** devices with several parts are added again over Matter as one accessory, in the app's default room, so their room is set once more. Devices with a single part, and everything in HomeKit, stay as they are.
- A Matter controller decides the room of a new accessory; the plugin has no say in it.

**بالعربية**

**عبر Matter، الجهاز متعدد الأجزاء ملحق واحد كما في HomeKit.**

- تجربة 1.1.3 نجحت في تطبيق المنزل، فصارت هي طريقة عرض كل جهاز متعدد الأجزاء عبر Matter: ملحق واحد يجمع أجزاءه (مقبس مع منافذ USB، مفتاح بثلاثة أزرار). ويستطيع التطبيق الآخر عرضها بطاقات منفصلة.
- لكل جهاز اختياره في خياراته تحت «طريقة الربط»: **عبر Matter، اجمع أجزاءه في ملحق واحد**. عند إلغائه يكون كل جزء ملحقًا مستقلًا له غرفته.
- **مرة واحدة بعد التحديث:** الأجهزة متعددة الأجزاء تُضاف من جديد عبر Matter ملحقًا واحدًا في الغرفة الافتراضية للتطبيق، فتُضبط غرفتها مرة أخرى. الأجهزة ذات الجزء الواحد وكل ما في HomeKit تبقى كما هي.
- غرفة الملحق الجديد يحددها تطبيق التحكم عبر Matter، وليس للإضافة يد فيها.

## 1.1.3

**A trial, for one device at a time: over Matter, its parts in one accessory.**

- In a device's Options, under "Shown through", a device with several parts has a new choice: **Trial: over Matter, hold its parts in one accessory**. Off unless you tick it, so nothing changes for anyone by itself.
- Ticked, the device is shown over Matter as one accessory holding its parts, as HomeKit shows it, and a line in the log says so. If the other app does not show it within a few minutes, untick it and each part is its own accessory again.
- Either change adds that device again over Matter, so its room is set once more. HomeKit is not affected.

**بالعربية**

**تجربة، لجهاز واحد في كل مرة: عبر Matter، أجزاؤه في ملحق واحد.**

- في خيارات الجهاز، تحت «طريقة الربط»، للجهاز متعدد الأجزاء خيار جديد: **تجربة: عبر Matter، اجمع أجزاءه في ملحق واحد**. يبقى مطفأً حتى تفعّله، فلا يتغير شيء تلقائيًا.
- عند تفعيله يُعرض الجهاز عبر Matter ملحقًا واحدًا يجمع أجزاءه كما يعرضه HomeKit، ويُكتب سطر بذلك في السجل. إذا لم يعرضه التطبيق الآخر خلال دقائق فألغِ الخيار ليعود كل جزء ملحقًا مستقلًا.
- كل تغيير هنا يضيف ذلك الجهاز من جديد عبر Matter، فتُضبط غرفته مرة أخرى. ويبقى HomeKit دون تأثر.

## 1.1.2

**Over Matter, each part of a device is its own accessory again.**

- 1.1.1 showed a device with several parts (a socket with its USB ports) as one Matter accessory holding them. In the Home app those devices did not appear at all, so this is taken back: each part is its own accessory over Matter, as in 1.1.0, where it worked.
- The accessories 1.1.1 made are removed by themselves. The parts come back as new accessories over Matter, so their room is set once more. HomeKit was not affected at any point.
- The quieter log of 1.1.1 stays.

**بالعربية**

**عبر Matter، يعود كل جزء من الجهاز ملحقًا مستقلًا.**

- الإصدار 1.1.1 عرض الجهاز متعدد الأجزاء (مقبس مع منافذ USB) ملحقًا واحدًا عبر Matter. في تطبيق المنزل لم تظهر تلك الأجهزة إطلاقًا، فتراجعنا عن ذلك: كل جزء ملحق مستقل عبر Matter كما في 1.1.0 حيث كان يعمل.
- الملحقات التي أنشأها 1.1.1 تُزال تلقائيًا. الأجزاء ترجع ملحقات جديدة عبر Matter، فتُضبط غرفتها مرة أخرى. ولم يتأثر HomeKit في أي وقت.
- السجل الأهدأ من 1.1.1 باقٍ.

## 1.1.1

**A quieter log in hybrid mode.**

- A device that misses one answer on the home network is still reached through the cloud at once, but the move is written in the log only when it lasts a minute, and the return only when the move was written. A hop of a few seconds and back, which some networks produce every few minutes, is no longer written each time.
- Nothing else changes: commands, the state shown in the Home app, HomeKit and Matter work as in 1.1.0.

**بالعربية**

**سجل أهدأ في الوضع الهجين.**

- الجهاز الذي يفوته رد واحد على الشبكة المحلية يُوصَل إليه عبر السحابة فورًا كما كان، لكن الانتقال يُكتب في السجل فقط إذا استمر دقيقة، والعودة تُكتب فقط إذا كُتب الانتقال. القفزة التي تدوم ثوانيَ ثم تعود، وتتكرر في بعض الشبكات كل بضع دقائق، لم تعد تُكتب كل مرة.
- ما سوى ذلك كما هو: الأوامر، والحالة الظاهرة في تطبيق المنزل، و HomeKit و Matter تعمل كما في 1.1.0.

## 1.1.0

**Matter, next to HomeKit.** Where Matter is switched on for this plugin's bridge in Homebridge 2, the same devices can be shown over Matter too, for Apple Home, Google Home, Alexa, SmartThings and others. Nothing changes for HomeKit until you choose it.

- **A choice of how each device is shown:** HomeKit (as always), HomeKit and Matter, or Matter alone. One choice for all devices under "Matter (optional)" in the settings page, and each device's own under "Shown through" in its Options. Applied without a restart.
- **The same device either way.** Its name, parts and options are the same, and there is one state. The Matter side is a mirror of what HomeKit holds, so every conversion (levels, colours, temperatures, positions) has one rule.
- **What is shown over Matter:** plugs and switches, with power, voltage, current and energy where the plug measures them; lights; air conditioners and heaters; curtains; fans; valves; contact, motion, presence, leak, temperature and humidity sensors. Time left on a timer, garage doors, air purifiers, humidifiers and the remaining sensors stay in HomeKit only.
- **HomeKit is not touched.** The Matter code is loaded only where Matter is on for the bridge, an error there is written in the log and goes no further, and a test holds the HomeKit accessories identical with Matter on and off.
- Requires Homebridge 2.4 or later for Matter; on anything older the plugin works as before.

**بالعربية**

**Matter بجانب HomeKit.** إذا فُعّل Matter لجسر هذه الإضافة في Homebridge 2 أمكن عرض نفس الأجهزة عبر Matter أيضًا، لتطبيق المنزل و Google Home و Alexa و SmartThings وغيرها. ويبقى HomeKit كما هو حتى تختار غير ذلك.

- **اختيار طريقة عرض كل جهاز:** HomeKit (كما هو دائمًا)، أو HomeKit و Matter، أو Matter فقط. اختيار واحد لكل الأجهزة تحت «Matter (اختياري)» في صفحة الإعدادات، ولكل جهاز اختياره تحت «طريقة الربط» في خياراته. يُطبَّق دون إعادة تشغيل.
- **الجهاز نفسه في الحالتين.** اسمه وأجزاؤه وخياراته واحدة، والحالة واحدة. جهة Matter مرآة لما في HomeKit، فلكل تحويل (المستويات، الألوان، الحرارة، المواضع) قاعدة واحدة.
- **ما يُعرض عبر Matter:** المقابس والمفاتيح، مع الواط والفولت والأمبير والاستهلاك إذا كان المقبس يقيسها؛ الإضاءة؛ المكيفات والدفايات؛ الستائر؛ المراوح؛ الصمامات؛ حساسات الباب والحركة والوجود والتسرب والحرارة والرطوبة. ويبقى في HomeKit فقط: الوقت الباقي للمؤقت، وأبواب الكراج، ومنقّيات الهواء، والمرطّبات، وباقي الحساسات.
- **HomeKit دون مساس.** كود Matter يُحمَّل فقط إذا كان Matter مفعّلًا للجسر، والخطأ فيه يُكتب في السجل ويقف عنده، واختبار يثبت أن أجهزة HomeKit متطابقة مع Matter وبدونه.
- Matter يتطلب Homebridge 2.4 أو أحدث، وعلى الأقدم تعمل الإضافة كما كانت.

## 1.0.4

- **A command that fails on the home network goes through the cloud at once.** With "Local first, cloud as a fallback", a device that looked reachable but did not take the command used to refuse it. The command is now sent through the cloud in the same breath. Every command is a value to hold (on, off, a level), so sending it twice changes nothing. Under "Local only" nothing is sent elsewhere.
- **"Local only" says exactly what it covers.** Commands from Apple Home stay on the home network. A device's own settings (under Options), and looking up a key the device changed, go through your account and need the internet. The settings page and the README now say so, and the device's own settings carry a "needs the internet" mark.
- **The log no longer names one cause when it cannot know.** A device that announces itself but gives no answer was said to be cut off by the Wi-Fi. That is one possibility among several; the log now lists them and what to try.

**بالعربية**

- **الأمر الذي يفشل محليًا يُرسل عبر السحابة فورًا.** في وضع «محلي أولًا والسحابة احتياطًا» كان الجهاز الذي يبدو متصلًا ثم يتعذر عليه تنفيذ الأمر يرفضه. صار الأمر يُرسل عبر السحابة في اللحظة نفسها. كل أمر هو قيمة مطلوبة (تشغيل، إطفاء، مستوى)، فإرساله مرتين يبقى دون أثر. وفي وضع «محلي فقط» يبقى كل شيء داخل الشبكة.
- **«محلي فقط» يذكر بدقة ما يشمله.** أوامر تطبيق المنزل تبقى على شبكة البيت. أما إعدادات الجهاز نفسه (في «خيارات») وجلب المفتاح إذا غيّره الجهاز فتمر عبر حسابك وتتطلب الإنترنت. صفحة الإعدادات و README يذكران ذلك، وعلى إعدادات الجهاز نفسه علامة «يتطلب الإنترنت».
- **السجل توقف عن الجزم بسبب واحد حين يتعذر العلم به.** الجهاز الذي يعلن عن نفسه ويبقى دون رد كان يوصف بأن الشبكة اللاسلكية قطعته. هذا احتمال من عدة احتمالات، وصار السجل يعددها ويذكر ما يُجرَّب.

## 1.0.3

- **Temperature step in Apple Home.** An air conditioner, heater or thermostat that takes half degrees (or finer) has a choice in its options: as the device, or a whole degree. The step is never finer than the device takes, it applies to every temperature dial of the device, and it is applied without a restart. A device that takes whole degrees only says so and has nothing to choose.
- **Fahrenheit devices.** A device that counts its set temperature in Fahrenheit is now converted both ways (Apple Home counts in Celsius), and its dial moves half a degree Celsius, which is one degree Fahrenheit at a time. It has nothing to choose: a whole degree Celsius would jump about 2°F.
- The value sent is rounded to the nearest one the device takes, within its range, and a dial whose range narrows no longer writes "illegal value" in the log.
- **The log names the Wi-Fi when it is the Wi-Fi.** A device that still announces itself but gives no answer at all to a connection was said to be busy with another plugin. Seen in a real home, the cause was the network: what the device sent arrived, what was sent to it did not, and reconnecting it from the router brought it back. The log now says so, and keeps the "another plugin or app holds its connections" explanation for a device that turns the connection away.

**بالعربية**

- **خطوة الحرارة في تطبيق المنزل.** المكيف أو الدفاية أو الثرموستات الذي يقبل نصف درجة (أو أدق) صار له اختيار في خياراته: حسب الجهاز، أو درجة كاملة. الخطوة تبقى دائمًا ضمن ما يقبله الجهاز، وتُطبَّق على كل مؤشرات الحرارة فيه ودون إعادة تشغيل. والجهاز الذي يقبل الدرجة الكاملة فقط يذكر ذلك دون اختيار.
- **أجهزة الفهرنهايت.** الجهاز الذي يعدّ حرارته بالفهرنهايت صارت قيمه تُحوَّل في الاتجاهين (تطبيق المنزل يحسب بالمئوية)، ومؤشره يتحرك نصف درجة مئوية، أي درجة فهرنهايت في كل خطوة. يبقى دون اختيار، لأن الدرجة المئوية الكاملة تقفز نحو درجتين فهرنهايت.
- القيمة المرسلة تُقرَّب إلى أقرب قيمة يقبلها الجهاز وضمن مداه، والمؤشر الذي يضيق مداه توقف عن كتابة «illegal value» في السجل.
- **السجل يسمّي الشبكة اللاسلكية حين تكون هي السبب.** الجهاز الذي ما زال يعلن عن نفسه لكنه يبقى دون أي رد على الاتصال كان يوصف بأنه مشغول ببلقن آخر. في بيت حقيقي تبيّن أن السبب هو الشبكة: ما يرسله الجهاز يصل، وما يُرسل إليه يضيع، وإعادة ربطه من الراوتر أعادته. صار السجل يقول ذلك، ويبقى تفسير «بلقن أو تطبيق آخر يمسك اتصالاته» للجهاز الذي يرفض الاتصال صراحة.

## 1.0.2

A part switched off in the settings no longer lingers in the Home app as "No Response".

- **Gone before Apple Home sees it.** Homebridge shows the accessories it kept to Apple Home before the plugin has built its devices. A part you switched off was shown for a moment and then taken away, and the Home app could miss the second change. Such a part is now taken out of the kept accessory before the bridge is shown. Only a part that is plainly switched off is removed; the device itself, its room, name and automations are untouched.
- **Apple Home is told to read again.** Fifteen seconds after any part is removed (at start, or when settings are applied without a restart) the plugin makes Apple Home fetch the device list again. One line in the log says so, with the reason.
- **A button: "Refresh the Home app".** Under "Support and troubleshooting" in the settings page. It does the same on request, without a restart and without anything being lost. A second press within thirty seconds is left out, so the changes do not pile up. The device, its UUID, its services and its room in Apple Home do not change.
- **Troubleshooting** in the README: what to try, in order, when a part still stays.

**بالعربية**

الجزء الذي تلغيه من الإعدادات يختفي من تطبيق المنزل بدل أن يبقى «لا توجد استجابة».

- **يُحذف قبل أن يراه Apple Home.** Homebridge يعرض الأجهزة المحفوظة على Apple Home قبل أن تكمل الإضافة بناء أجهزتها. الجزء الملغى كان يظهر لحظة ثم يُحذف، وقد يفوت تطبيق المنزل التغيير الثاني. صار هذا الجزء يُحذف من الجهاز المحفوظ قبل عرض الجسر. يُحذف فقط الجزء الملغى بوضوح، ويبقى الجهاز نفسه وغرفته واسمه وأتمتته كما هي.
- **إبلاغ Apple Home ليقرأ من جديد.** بعد 15 ثانية من حذف أي جزء (عند التشغيل، أو عند تطبيق الإعدادات دون إعادة تشغيل) تجعل الإضافة Apple Home يجلب قائمة الأجهزة من جديد. ويُكتب سطر واحد في السجل مع السبب.
- **زر «حدّث تطبيق المنزل».** تحت «الدعم وحل المشكلات» في صفحة الإعدادات. يفعل الشيء نفسه عند الطلب، دون إعادة تشغيل ودون أن يضيع شيء. الضغطة الثانية خلال ثلاثين ثانية تُتجاهل حتى تبقى التغييرات دون تراكم. ويبقى الجهاز و UUID الخاص به وخدماته وغرفته في Apple Home كما هي.
- **قسم «حل المشكلات»** في README: ما تجربه بالترتيب إذا بقي الجزء.

## 1.0.1

- **Why a device stays "No Response" is said more exactly.** When a device does not connect, the log now tells the two causes apart. Still announcing itself: it is on the Wi-Fi but does not accept the connection, which is what happens when another plugin or app holds its few local connections, or the device needs to be switched off and on. Not heard for some minutes: this computer does not hear it at all, even if the router lists it as connected.

**بالعربية**

- **سبب بقاء الجهاز على «No Response» صار أدق.** عند فشل الاتصال بجهاز يفرّق السجل بين سببين. الجهاز ما زال يعلن عن نفسه: هو على الشبكة لكنه يرفض الاتصال، وهذا يحدث حين يمسك بلقن أو تطبيق آخر اتصالاته المحلية القليلة، أو حين يحتاج الجهاز إلى فصل الكهرباء وإعادتها. الجهاز صامت منذ دقائق: هذا الحاسب يعجز عن سماعه أصلًا، حتى لو أظهره الراوتر متصلًا.

## 1.0.0

The first stable release. The plugin has run in a real home on every way of reaching devices (local only, local first with the cloud as a fallback, cloud only), with the account linked by QR code and no developer account.

- **A command during a short loss is carried out.** A device that drops off the Wi-Fi for a few seconds used to refuse every command until it was back ("command not carried out: The device is not reachable"). The command now waits up to six seconds while the device is asked again at once, and goes through when it answers.
- **A short loss is not shown.** A device that comes back within 35 seconds (20 before) is not marked "No Response" and writes nothing in the log. Devices that miss a moment at dawn and return half a minute later stay quiet.
- **One line, not thirteen.** Dragging a light's slider while the light is away wrote the same refusal for every step. The same refusal is now written once in thirty seconds.
- From here, a change that breaks a setting or a name comes only with a new major number.

**بالعربية**

أول إصدار مستقر. البلقن اشتغل في بيت حقيقي على كل طرق الوصول إلى الأجهزة (محلي فقط، محلي أولًا والسحابة احتياطًا، السحابة فقط)، والحساب مربوط برمز QR ودون حساب مطوّر.

- **الأمر أثناء انقطاع قصير يُنفَّذ.** الجهاز الذي يغيب عن الشبكة ثوانيَ كان يرفض كل أمر حتى يعود («command not carried out: The device is not reachable»). صار الأمر ينتظر حتى ست ثوانٍ، ويُسأل الجهاز من جديد فورًا، ويُنفَّذ عند رده.
- **الانقطاع القصير يبقى مخفيًا.** الجهاز الذي يعود خلال 35 ثانية (كانت 20) يبقى دون علامة «No Response» ودون سطر في السجل. الأجهزة التي تغيب لحظة عند الفجر وتعود بعد نصف دقيقة تبقى هادئة.
- **سطر واحد بدل ثلاثة عشر.** سحب شريط سطوع المصباح وهو غائب كان يكتب الرفض نفسه لكل خطوة. صار الرفض نفسه يُكتب مرة واحدة كل ثلاثين ثانية.
- ومن الآن يأتي أي تغيير يكسر إعدادًا أو اسمًا مع رقم رئيسي جديد فقط.

## 0.3.9

- **Screenshots.** The pictures in the README follow the redrawn settings page. Nothing changes in how the plugin works.

**بالعربية**

- **الصور.** صور الشرح في README صارت بشكل صفحة الإعدادات الجديد. بقي عمل البلقن كما هو دون تغيير.

## 0.3.8

The settings page, redrawn. Every option, note and button is kept; what changed is how they are laid out and how the page answers.

- **Easier on a phone.** Each device is a row of its own: name, address and room, state, then Options and Remove side by side with room between them. Fields are large enough to type in without the page zooming, and nothing runs off the side.
- **Options in sections.** A device's options are grouped under plain headings: Name, Shown in HomeKit, The device's own settings, Advanced. The long notes fold away behind a "What is this?" line and open when pressed, so the choices come first and the explanation is one press away.
- **The device's own settings read at a glance.** Each setting is a line with its field and its state beside it ("not running", "Inching is on").
- **It answers.** A pressed button shows that it is working and cannot be pressed twice; the device's settings show a placeholder while they are read; the list is redrawn only when something really changed, so the page stays still.
- **Dark mode.** The page follows Homebridge's light or dark.

**بالعربية**

صفحة الإعدادات برسم جديد. بقيت كل الخيارات والملاحظات والأزرار؛ الذي تغيّر هو ترتيبها وطريقة استجابة الصفحة.

- **أسهل على الجوال.** كل جهاز في صف مستقل: الاسم، العنوان والغرفة، الحالة، ثم «خيارات» و«إزالة» متجاورين وبينهما مسافة. الخانات بحجم يسمح بالكتابة دون تكبير الصفحة، ولا يخرج شيء عن حافة الشاشة.
- **الخيارات في أقسام.** خيارات الجهاز مجموعة تحت عناوين واضحة: الاسم، ما يظهر في HomeKit، إعدادات الجهاز نفسه، متقدم. الملاحظات الطويلة مطوية خلف سطر «ما هذا؟» وتُفتح بضغطة، فتأتي الخيارات أولًا والشرح على بعد ضغطة.
- **إعدادات الجهاز نفسه تُقرأ بنظرة.** كل إعداد في سطر، بجانبه خانته وحالته («غير مشتغل»، «Inching مفعّل»).
- **تستجيب.** الزر المضغوط يُظهر أنه يعمل ولا يُضغط مرتين؛ وإعدادات الجهاز تعرض شكلًا مؤقتًا أثناء قراءتها؛ والقائمة تُرسم من جديد فقط إذا تغيّر شيء فعلًا، فتبقى الصفحة ثابتة.
- **الوضع الداكن.** الصفحة تتبع وضع Homebridge الفاتح أو الداكن.

## 0.3.7

- **Short names.** Apple Home cuts a long name on its tile. What follows the device's name is now kept short: "Timer" for the timer, "Inch" for the Inching time left ("Boiler Timer", "Boiler Inch"), and after a longer word for the part the timer shortens to "Tmr" ("Toaster Charger Tmr"). Each of them has a field in the device's options to put your own word instead.

**بالعربية**

- **أسماء قصيرة.** تطبيق المنزل يقطع الاسم الطويل على البلاطة. ما يأتي بعد اسم الجهاز صار قصيرًا: «Timer» للمؤقت و«Inch» للوقت الباقي على Inching («Boiler Timer» و«Boiler Inch»)، وبعد كلمة أطول للجزء يُختصر المؤقت إلى «Tmr» («Toaster Charger Tmr»). ولكل واحد خانة في خيارات الجهاز تكتب فيها كلمتك بدلها.

## 0.3.6

- **Inching time left: no figure rather than a wrong one.** The time is counted from the moment the switch comes on, so it is shown only when that moment was really seen. A switch found on after the device was out of reach, or after the bridge was down, used to be counted from the moment it was found, which showed more time than was left. It now shows nothing until the switch is turned on again while watched. A moment kept across a restart is used only while its time is still running.
- **A timer carries the name you gave its switch.** The time left was named after the part as it came ("Kitchen Toaster Switch 1 Timer") and not after the word typed for that part in the options. It now follows your word: "Kitchen Toaster Timer" for the part that carries the device's name alone, "Kitchen Toaster USB Timer" for the part you called USB. The same for Inching.

**بالعربية**

- **الوقت الباقي على Inching: بلا رقم أفضل من رقم خاطئ.** الوقت يُحسب من لحظة تشغيل المفتاح، فيُعرض فقط إذا شوهدت تلك اللحظة فعلًا. المفتاح الذي يُوجد مشتغلًا بعد انقطاع الوصول إلى الجهاز أو بعد توقف الجسر كان يُحسب من لحظة العثور عليه، فيعرض وقتًا أكثر من الباقي. صار يبقى بلا رقم حتى يُشغَّل من جديد وهو مراقَب. واللحظة المحفوظة عبر إعادة التشغيل تُستخدم ما دام وقتها لم ينتهِ.
- **العدّاد يحمل الاسم الذي أعطيته لمفتاحه.** كان الوقت الباقي يُسمّى بالاسم الأصلي للجزء («Kitchen Toaster Switch 1 Timer») وليس بالكلمة التي كتبتها لذلك الجزء في الخيارات. صار يتبع كلمتك: «Kitchen Toaster Timer» للجزء الذي يحمل اسم الجهاز وحده، و«Kitchen Toaster USB Timer» للجزء الذي سمّيته USB. وكذلك عدّاد Inching.

## 0.3.5

- **A timer as an accessory of its own.** Apple Home shows, at the top of a room, the average of the room's light sensors, so four timers in a kitchen read "15 lux" when one of them said 60. The time left can now be an accessory apart from its plug: make a room for timers in Apple Home and move it there once. The kitchen's top line is left alone, and every timer of the house is on one screen. This is what a newly ticked timer does; one ticked before stays with its plug until changed in the device's options ("With the plug" or "As an accessory of its own").
- **The timer and the auto-off are two things, each with its own figure.** One figure used to carry whichever ended first. Now the device's options list them apart: *Timer: time left* (a time set once, after which the switch changes over) and *Inching: time left* (every time the switch comes on, it goes off by itself after the set time). Each is ticked on its own and placed on its own. A timer ticked before this version shows the timer alone now: tick the Inching line to see its time left.
- **"Inching", as the Tuya app calls it.** The auto-off is named Inching throughout: the switch that turns it on and off ("Boiler Inching"), its time in the device's settings, and its time left ("Boiler Inching Timer"). "Timer" is kept for the timer alone.

**بالعربية**

- **العدّاد ملحقًا مستقلًا.** تطبيق المنزل يعرض في أعلى الغرفة متوسط حساسات الإضاءة فيها، فأربعة عدّادات في المطبخ كانت تُقرأ «15 lux» وأحدها يقول 60. صار الوقت الباقي يُنشر ملحقًا منفصلًا عن مقبسه: تنشئ غرفة للعدّادات في تطبيق المنزل وتنقله إليها مرة واحدة، فيسلم شريط المطبخ وتجتمع عدّادات البيت في شاشة واحدة. هذا ما يفعله العدّاد الذي تحدّده من الآن، والمحدَّد سابقًا يبقى مع مقبسه حتى تغيّره من خيارات الجهاز («With the plug» أو «As an accessory of its own»).
- **المؤقت والإطفاء التلقائي شيئان، ولكل واحد رقمه.** كان رقم واحد يحمل الأقرب انتهاءً منهما. صارت خيارات الجهاز تعرضهما منفصلين: «المؤقت: الوقت الباقي» (وقت يُضبط مرة وبعده ينعكس المفتاح) و«Inching: الوقت الباقي» (كلما اشتغل المفتاح انطفأ من نفسه بعد المدة المضبوطة). كل واحد يُحدَّد ويوضع في مكانه على حدة. والعدّاد المحدَّد قبل هذه النسخة صار للمؤقت وحده، فحدّد سطر Inching لترى وقته الباقي.
- **الاسم «Inching» كما في تطبيق Tuya.** الإطفاء التلقائي صار اسمه Inching في كل مكان: المفتاح الذي يفعّله ويوقفه («Boiler Inching»)، ومدته في إعدادات الجهاز، ووقته الباقي («Boiler Inching Timer»). وبقي اسم «Timer» للمؤقت وحده.

## 0.3.4

- **The time left until an auto-off shows in Apple Home.** The figure beside the plug was the timer's alone; a plug counts its auto-off (inching) without a word, so nothing moved. It is now worked out here: from the auto-off time set in the device and the moment the switch came on. With a timer running too, the figure is whichever ends first. A switch that was already on when the plugin first saw it shows nothing until it is switched again.

**بالعربية**

- **الوقت الباقي حتى الإطفاء التلقائي يظهر في تطبيق المنزل.** كان الرقم بجانب المقبس للمؤقت وحده، والمقبس يعدّ إطفاءه التلقائي (inching) بصمت، فلم يتحرك شيء. صار يُحسب هنا: من مدة الإطفاء المضبوطة في الجهاز ولحظة تشغيل المفتاح. وإذا كان مؤقت يعمل معه فالرقم للأقرب انتهاءً. والمفتاح الذي كان مشتغلًا حين رأته الإضافة أول مرة يبقى بلا رقم حتى يُشغَّل من جديد.

## 0.3.3

- **The time left in Apple Home now follows the timer.** Some plugs count their timer down without saying so on the home network, so the figure stayed at zero. A plug whose time left is shown is now asked for its state every 20 seconds; between two answers the figure keeps counting down by itself.

**بالعربية**

- **الوقت الباقي في تطبيق المنزل صار يتبع المؤقت.** بعض المقابس تعدّ مؤقتها دون أن تعلن ذلك على الشبكة المحلية، فكان الرقم يبقى صفرًا. المقبس الذي يُعرض وقته الباقي يُسأل الآن عن حالته كل 20 ثانية، وبين الإجابتين يتناقص الرقم من نفسه.

## 0.3.2

- **The time left on a plug's timer, in Apple Home (trial, your choice).** Apple gives a plug no place for time left, so it is offered as a light sensor beside the plug: its figure is the minutes left ("12 lux" reads as 12 minutes; the word is Apple's). Tick it in the device's options; it counts down between the device's reports, and can start an automation ("when it falls under 1"). The timer itself is still set in the device's own settings.
- The settings page: more room between the "Advanced" line and the Save button, which was pressed by mistake.

**بالعربية**

- **الوقت الباقي على مؤقت المقبس داخل تطبيق المنزل (تجريبي، باختيارك).** Apple لم تجعل للمقبس خانة للوقت الباقي، فيُعرض حساسَ إضاءة بجانب المقبس رقمه هو الدقائق الباقية («12 lux» تعني 12 دقيقة، والكلمة من Apple). تحدّده من خيارات الجهاز، ويتناقص بين تقارير الجهاز، ويصلح لبدء أتمتة («عند نزوله عن 1»). والمؤقت نفسه يُضبط من إعدادات الجهاز كما هو.
- صفحة الإعدادات: مسافة أوسع بين سطر «Advanced» وزر الحفظ الذي كان يُضغط بالخطأ.

## 0.3.1

Cases found in two reviews of 0.3.0.

- **A key lookup the account did not answer is asked again within minutes.** Before, a lookup that failed for lack of internet still counted, and the device waited six hours for the next one. Only an answer from the account starts the long wait now.
- **A setting the device did not take is not left on the page.** When changing one of the device's own settings fails, the page says so and reads the setting again, so it shows what the device really holds.
- **A timer in the device's own numbers.** Its scale, its step and the least and most it accepts are applied when the timer is set and read; before, seconds were sent as they were.
- **The auto-off time, each switch apart.** A device with several switches shows one line for each; changing one no longer changes the others.
- **The time left counts down on the page**, and is read from the device again when it ends.
- **A filter's life is shown only when the device calls it a percent** (or gives no unit and counts to 100). A life in days with a scale under 100 was taken for a percent.

**بالعربية**

حالات ظهرت في مراجعتين لـ 0.3.0.

- **البحث عن المفتاح الذي لم يجب عنه الحساب يُعاد خلال دقائق.** كان البحث الفاشل لانقطاع الإنترنت يُحسب، فينتظر الجهاز ست ساعات للبحث التالي. الآن يبدأ الانتظار الطويل بعد إجابة الحساب فقط.
- **الإعداد الذي لم يقبله الجهاز لا يبقى في الصفحة.** حين يفشل تغيير أحد إعدادات الجهاز تذكر الصفحة ذلك وتقرأ الإعداد من جديد، فتعرض ما في الجهاز فعلًا.
- **المؤقت بأرقام الجهاز نفسه.** معامل القياس والخطوة وأقل قيمة وأكثرها تُطبَّق عند ضبط المؤقت وقراءته، وكانت الثواني تُرسل كما هي.
- **مدة الإطفاء التلقائي لكل مفتاح على حدة.** الجهاز الذي فيه أكثر من مفتاح يعرض سطرًا لكل واحد، وتغيير أحدها لم يعد يغيّر الباقي.
- **الوقت الباقي يتناقص في الصفحة**، ويُقرأ من الجهاز من جديد عند انتهائه.
- **عمر الفلتر يظهر فقط إذا سمّاه الجهاز نسبة مئوية** (أو كان بلا وحدة ويعدّ حتى 100). كان العمر بالأيام بمقياس أقل من 100 يُحسب نسبة.

## 0.3.0

Less to do by hand when something changes or goes wrong, and the two cases left open by the review of 0.2.1.

- **A new local key is fetched by itself.** A device reset and paired again in the Tuya app gets a new key and stops letting the plugin in. After a few refusals the plugin looks the key up again in your linked account (at most once every six hours for a device) and opens the device with it. **Bring again** is no longer needed for that.
- **The device's own settings, in its options**: what a plug does when power returns (stay off, turn on, as it was), its indicator light and its child lock. Shown only when your account says the device has the setting, with the device's own choices; sent through your account like the Tuya app does, and not added to Apple Home.
- **A timer with the time left, and the auto-off time**, in the same place: set a plug's timer in minutes, see how much is left, stop it; and set how many seconds the auto-off (inching) waits, which before was only in the Tuya app. A timer the device counts in another unit is left alone.
- **Air purifiers (trial)**: the child lock shows in Apple Home, and the filter's life with its "change the filter" notice when the device gives the life as a percent. Days left are not turned into a percent by guessing.
- **A report for support**: one button makes a description of each device (kind, protocol, functions and data points, what the plugin uses and what it does not) to send when a device does not work or is of a kind not covered yet. It holds no keys, no account, no addresses and no device names.
- **A stopped cloud stays stopped.** An answer from the cloud that arrived after a stop (unlinking the account while a request was on its way) could open a connection again. Each start is now a run of its own, and an answer for a run that is over opens nothing and changes nothing.
- **Energy is told apart by the time on each report**, not by its amount alone. The same report arriving both ways (home and cloud) carries the same time and is counted once; two like amounts with different times are both counted. The total is the plugin's own sum: a close figure, not a meter's reading.

**بالعربية**

عمل يدوي أقل حين يتغير شيء أو يتعطل، والحالتان الباقيتان من مراجعة 0.2.1.

- **المفتاح المحلي الجديد يُجلب من نفسه.** الجهاز الذي يُعاد ضبطه وربطه في تطبيق Tuya يأخذ مفتاحًا جديدًا فيرفض الإضافة. بعد بضع محاولات مرفوضة تبحث الإضافة عن المفتاح من جديد في حسابك المرتبط (مرة كل ست ساعات على الأكثر للجهاز) وتفتح الجهاز به، فلا تحتاج **Bring again** لهذا.
- **إعدادات الجهاز نفسه داخل خياراته**: ما يفعله المقبس عند عودة الكهرباء (يبقى مطفأ، يشتغل، كما كان)، وضوء المؤشر، وقفل الأطفال. تظهر فقط إذا ذكر حسابك أن الجهاز يدعمها وبخياراته هو، وتُرسل عبر حسابك كما يفعل تطبيق Tuya، ولا تُضاف إلى تطبيق المنزل.
- **مؤقت مع الوقت الباقي، ومدة الإطفاء التلقائي** في المكان نفسه: تضبط مؤقت المقبس بالدقائق وترى كم بقي وتوقفه، وتضبط عدد ثواني الإطفاء التلقائي (inching) بعد أن كان في تطبيق Tuya وحده. والمؤقت الذي يعدّه الجهاز بوحدة أخرى يُترك كما هو.
- **منقيات الهواء (تجريبي)**: قفل الأطفال يظهر في تطبيق المنزل، وعمر الفلتر مع تنبيه «غيّر الفلتر» إذا أعطاه الجهاز نسبة مئوية. والأيام الباقية لا تُحوَّل إلى نسبة بالتخمين.
- **تقرير للدعم**: زر واحد ينشئ وصفًا لكل جهاز (نوعه، البروتوكول، وظائفه ونقاط بياناته، ما تستخدمه الإضافة وما تتركه) لترسله حين يتعطل جهاز أو يكون من نوع غير مدعوم بعد. يخلو من المفاتيح والحساب والعناوين وأسماء الأجهزة.
- **السحابة الموقوفة تبقى موقوفة.** كانت إجابة تصل من السحابة بعد الإيقاف (إلغاء ربط الحساب وطلب في الطريق) قد تفتح اتصالًا من جديد. صار كل بدء دورة مستقلة، وإجابة الدورة المنتهية لم تعد تفتح شيئًا أو تغيّر شيئًا.
- **الطاقة تُميَّز بالوقت المكتوب على كل تقرير** وليس بكميته وحدها. التقرير نفسه إذا وصل من الطريقين (المحلي والسحابة) يحمل الوقت نفسه فيُحسب مرة، والكميتان المتشابهتان بوقتين مختلفين تُحسبان معًا. والمجموع تجمعه الإضافة: رقم قريب وليس قراءة عدّاد.

## 0.2.1

Recovery from faults, after a review of 0.2.0, and more kinds added by hand.

- **A bridge started without internet reaches the cloud by itself when it is back.** Before, a first failure stopped every further try until a restart.
- **What the cloud says late no longer undoes what the home network said.** While a device is reached at home, the cloud is listened to only for what it alone knows.
- **A colour change is always answered.** Hue and saturation leave as one command; before, the first of the two requests was left waiting.
- **Unlinking the account stops the cloud at once**, and a session that is ending no longer writes the account back. Linking again takes effect without a restart.
- **Live updates from the cloud** count only once every subscription was accepted; a refused one is tried again, and one renewal timer is kept instead of one per reconnection.
- **Energy is counted once** when the same report arrives both ways while the link moves between home and cloud.
- **More kinds can be added by hand** (for a device that is not in the account): a switch with 2, 3 or 4 buttons, and as a trial a white light (warm to cool), a colour light and a curtain. Any other kind is added from the account, which knows the device's real data points.
- The README says where power readings show (Eve and similar apps, not Apple's Home app) and what the kWh total leaves out.

**بالعربية**

التعافي من الأعطال بعد مراجعة 0.2.0، وأنواع أكثر تُضاف يدويًا.

- **الجسر الذي يبدأ دون إنترنت يصل إلى السحابة من نفسه حين يعود.** كان أول فشل يوقف كل محاولة لاحقة حتى إعادة التشغيل.
- **ما تقوله السحابة متأخرًا لم يعد يُلغي ما قالته الشبكة المحلية.** ما دام الجهاز موصولًا محليًا، يُؤخذ من السحابة ما تعرفه هي وحدها فقط.
- **تغيير اللون يُجاب دائمًا.** درجة اللون والتشبع يخرجان في أمر واحد، وكان أول الطلبين يبقى معلّقًا.
- **إلغاء ربط الحساب يوقف السحابة فورًا**، والجلسة المنتهية لم تعد تعيد كتابة الحساب. وإعادة الربط تُطبَّق دون إعادة تشغيل.
- **التحديثات الحية من السحابة** تُعتمد بعد قبول كل الاشتراكات فقط، والمرفوض منها يُعاد، ويبقى مؤقت تجديد واحد بدل مؤقت لكل إعادة اتصال.
- **الطاقة تُحسب مرة واحدة** حين يصل التقرير نفسه من الطريقين في أثناء انتقال الاتصال بين المحلي والسحابة.
- **أنواع أكثر تُضاف يدويًا** (لجهاز خارج الحساب): مفتاح بزرّين أو ثلاثة أو أربعة، وبصفة تجريبية إضاءة بيضاء (دافئة إلى باردة) وإضاءة ملونة وستارة. وأي نوع آخر يُضاف من الحساب، فهو يعرف نقاط بيانات الجهاز الحقيقية.
- صفحة الإضافة توضح أين تظهر قراءات الطاقة (Eve وما يشبهه، وليس تطبيق المنزل من Apple) وما يخرج عن مجموع kWh.

## 0.2.0

The first stable version. Everything in the 0.2 trial versions, tried in a real home: local control, the cloud as a fallback, cloud only, and settings that take effect without a restart.

- **No developer account and nothing typed per device**: link your Tuya or Smart Life account once by scanning a code; names, rooms and local keys come by themselves.
- **Three ways to reach your devices**, changed at any time without a restart: local only, local first with the cloud as a fallback, or the cloud only.
- **Plugs, sockets with a USB port, switches and dimmers** are covered. Every other kind (lights with colour, air conditioners, fans, curtains, sensors and more) is marked **Trial** in the settings until it is confirmed on real devices.
- **A link at home that drops for a moment is no longer written as a move to the cloud.** With the cloud as a fallback, a device is given five seconds to answer at home before the cloud is said to carry it; a command sent meanwhile still goes through the cloud at once. The log at start is one line a device, not two.

**بالعربية**

أول نسخة مستقرة. فيها كل ما في نسخ 0.2 التجريبية بعد تجربته في بيت حقيقي: التحكم المحلي، والسحابة بديلًا، والسحابة وحدها، وإعدادات تُطبَّق دون إعادة تشغيل.

- **بدون حساب مطور وبدون إدخال لكل جهاز**: تربط حسابك في Tuya أو Smart Life مرة واحدة بمسح رمز، وتأتي الأسماء والغرف والمفاتيح المحلية من نفسها.
- **ثلاث طرق للوصول إلى أجهزتك** تغيّرها متى شئت دون إعادة تشغيل: محلي فقط، أو محلي أولًا والسحابة بديل، أو السحابة وحدها.
- **المقابس، والمقابس التي فيها منفذ USB، والمفاتيح والمخفّتات** مدعومة. وكل نوع آخر (الإضاءة الملونة، والمكيفات، والمراوح، والستائر، والحساسات وغيرها) عليه وسم **«تجريبي»** في الإعدادات حتى يتأكد على أجهزة حقيقية.
- **انقطاع الاتصال المحلي للحظة لم يعد يُكتب انتقالًا إلى السحابة.** مع السحابة بديلًا يُمهل الجهاز خمس ثوانٍ ليجيب محليًا قبل أن يُذكر أنه عبر السحابة، والأمر الذي يُرسل في أثنائها يمر عبر السحابة فورًا. وسجل البدء سطر واحد لكل جهاز بدل سطرين.

## 0.2.0-beta.2

Settings take effect without restarting the bridge.

- **What you change in the settings reaches Apple Home by itself within a few seconds**: a name, a part ticked or unticked, a word for a part, readings, a device added or removed. The page says so after saving instead of asking for a restart.
- **Devices you did not touch keep their connection.** Only the device whose options changed is opened again. Changing how devices are reached (local, fallback, cloud) opens all of them again, still without a restart.
- **Devices brought again from the account** are picked up the same way.
- A warning about a device (no key yet, needs the cloud) is written to the log once, not at every change.
- The page shows where the User Code and the scan button are in the Tuya app (README).

**بالعربية**

الإعدادات تُطبَّق دون إعادة تشغيل الجسر.

- **ما تغيّره في الإعدادات يصل إلى تطبيق المنزل من نفسه خلال ثوانٍ**: اسم، أو جزء تحدّده أو تلغيه، أو كلمة لجزء، أو القراءات، أو جهاز تضيفه أو تحذفه. وتذكر الصفحة ذلك بعد الحفظ بدل طلب إعادة التشغيل.
- **الأجهزة التي لم تغيّرها تبقى على اتصالها.** يُعاد فتح الجهاز الذي تغيّرت خياراته وحده. وتغيير طريقة الوصول (محلي، بديل، سحابي) يعيد فتح الأجهزة كلها، ودون إعادة تشغيل أيضًا.
- **الأجهزة التي تجلبها من الحساب مرة أخرى** تُلتقط بالطريقة نفسها.
- التحذير عن جهاز (ينقصه المفتاح، أو يحتاج السحابة) يُكتب في السجل مرة واحدة، وليس مع كل تغيير.
- صفحة الإضافة تعرض مكان User Code وزر المسح في تطبيق Tuya.

## 0.2.0-beta.1

Every common kind of Tuya device, as a trial, and Tuya's cloud as an optional fallback. Your devices and settings are kept; nothing changes for plugs and dimmers unless you choose the fallback.

- **Local first, cloud as a fallback (your choice in step 1).** A device that cannot be reached on your home network goes through Tuya's cloud instead of showing "No Response", and returns to the home network by itself when it answers there again. The log and the settings page say which way each device is reached. "Local only" stays as it was and never touches the cloud; "Cloud only" is there for devices on another network.
- **Changes arrive by themselves through the cloud too**, by Tuya's message service, as in Home Assistant; if that service cannot be reached, the state is asked for every half minute.
- **More kinds of device, marked Trial**: colour and white lights (warmth and colour), air conditioners, heaters and thermostats, fans, curtains and windows, garage doors, air purifiers, humidifiers and dehumidifiers, valves, and sensors (door, motion, presence, leak, gas, smoke, CO, CO2, temperature, humidity, light, PM2.5) with battery level. They follow Tuya's standard functions for each kind and have not been confirmed on real devices yet: please report what does not behave.
- **Battery sensors and devices behind a Zigbee or Bluetooth hub** work with the cloud as a fallback; with "Local only" the settings say they need it.
- **A curtain whose open and closed are the wrong way round** has a "reverse" tick in its options.
- **Why a device is not reachable is said in plain words** (not answering on the network, refused, did not answer in time), with the system's own code after it.
- **Plugs, switches and dimmers** behave as in 0.1; they are not marked Trial.

**بالعربية**

كل الأنواع الشائعة من أجهزة Tuya بصفة تجريبية، وسحابة Tuya بديلًا اختياريًا. تبقى أجهزتك وإعداداتك كما هي، ويبقى سلوك المقابس والمخفّتات كما هو إلا إذا اخترت البديل.

- **محلي أولًا والسحابة بديل (باختيارك في الخطوة 1).** الجهاز الذي يتعذر الوصول إليه على شبكة بيتك يمر عبر سحابة Tuya بدل «لا يستجيب»، ويعود إلى الشبكة المحلية بنفسه عندما يجيب عليها من جديد. السجل وصفحة الإعدادات يذكران طريق الوصول إلى كل جهاز. وضع «محلي فقط» يبقى كما كان بعيدًا عن السحابة تمامًا، ووضع «سحابي فقط» للأجهزة الموجودة على شبكة أخرى.
- **التغييرات تصل من نفسها عبر السحابة أيضًا** بخدمة الرسائل من Tuya كما في Home Assistant، وإذا تعذر الوصول إلى الخدمة تُسأل الحالة كل نصف دقيقة.
- **أنواع أجهزة أخرى بوسم «تجريبي»**: الإضاءة الملونة والبيضاء (الدفء واللون)، والمكيفات والدفايات والثرموستات، والمراوح، والستائر والنوافذ، وأبواب الكراج، ومنقّيات الهواء، والمرطّبات ومزيلات الرطوبة، والصمامات، والحساسات (الباب، الحركة، الوجود، التسرب، الغاز، الدخان، CO، CO2، الحرارة، الرطوبة، الضوء، PM2.5) مع مستوى البطارية. هذه الأنواع مبنية على وظائف Tuya القياسية ولم تُؤكَّد بعد على أجهزة حقيقية، فأبلغ عمّا يتصرف بغير المتوقع.
- **الحساسات التي تعمل ببطارية والأجهزة خلف بوابة Zigbee أو Bluetooth** تعمل مع السحابة بديلًا، ومع «محلي فقط» تذكر الإعدادات أنها تحتاجها.
- **الستارة التي ينعكس فيها الفتح والإغلاق** لها خيار «اعكسهما» في خياراتها.
- **سبب تعذر الوصول إلى الجهاز يُكتب بكلام مفهوم** (يتعذر الوصول إليه على الشبكة، رفض الاتصال، لم يجب في الوقت)، وبعده رمز النظام.
- **المقابس والمفاتيح والمخفّتات** تعمل كما في 0.1، ودون وسم «تجريبي».

## 0.1.0-beta.4

Energy used is counted correctly. Nothing to set, and your settings are kept.

- **Energy used (kWh) was counted several times over**: every time the plug was asked for its readings it repeated the last amount, and each repeat was added. Only the amounts the plug sends of its own accord are counted now. The count starts again from zero with this version.
- **The options of a plug say which readings it reports** (watts, volts, amps, energy used): a plug that does not measure volts or amps shows none in Eve.

**بالعربية**

يُحسب الاستهلاك الآن حسابًا صحيحًا. لا تحتاج إعداد شيء، وتبقى إعداداتك كما هي.

- **كان الاستهلاك (kWh) يُحسب مكررًا**: في كل مرة يُسأل المقبس عن قراءاته يعيد آخر كمية، وكانت كل إعادة تُضاف. تُحسب الآن الكميات التي يرسلها المقبس من نفسه فقط. ويبدأ العدّ من الصفر مع هذا الإصدار.
- **خيارات المقبس تذكر القراءات التي يرسلها** (الواط، الفولت، الأمبير، الاستهلاك): المقبس الذي يخلو من قياس الفولت أو الأمبير تغيب قراءتهما عنه في Eve.

## 0.1.0-beta.3

A device that does not connect now says why, in the log and on the settings page. Nothing to set, and your settings are kept.

- **The reason a device is not reachable is shown**: it has not announced itself on the network Homebridge is on, or it was found at an address and the connection failed (with the device's own answer), or the device closed the connection. The same sentence is in the log line that says "No Response".
- **The settings page shows who is connected at once**, instead of up to a minute later.
- **A socket with a USB port is named as you would say it**: the socket carries the device's own name and the port adds "USB" ("Kitchen Toaster" and "Kitchen Toaster USB"). A USB port is now also recognised by the name the account gives it, after "Bring again".
- **Power readings (optional, on by default where the device reports them)**: watts, volts, amps and energy used, read locally about every 10 seconds and shown in the Eve app and other HomeKit apps that read them. Apple's Home app does not display power figures. Energy used is counted from when the option is on.
- **A dimmer shows its own name**, without "Light 1" added after it.
- **Each part can be given its own word** in the device's options, for a device the account does not describe well: type "USB" beside the part, or leave the box empty for the part that carries the device's name alone.

**بالعربية**

الجهاز الذي يتعذر الاتصال به يذكر السبب الآن في السجل وفي صفحة الإعدادات. لا تحتاج إعداد شيء، وتبقى إعداداتك كما هي.

- **يظهر سبب تعذر الوصول إلى الجهاز**: لم يعلن عن نفسه على الشبكة التي عليها Homebridge، أو وُجد على عنوان وفشل الاتصال (مع ردّ الجهاز نفسه)، أو أغلق الجهاز الاتصال. والجملة نفسها تظهر في سطر السجل الذي يقول «No Response».
- **صفحة الإعدادات تعرض المتصل من الأجهزة فورًا** بدل الانتظار حتى دقيقة.
- **المقبس الذي فيه منفذ USB يُسمّى كما تنطقه**: المقبس يحمل اسم الجهاز نفسه والمنفذ يضيف «USB» («Kitchen Toaster» و«Kitchen Toaster USB»). ويُتعرَّف على منفذ USB الآن أيضًا من الاسم الذي يعطيه الحساب له، بعد «اجلب من جديد».
- **قراءات الكهرباء (اختيارية، ومفعّلة تلقائيًا في الجهاز الذي يرسلها)**: الواط والفولت والأمبير والاستهلاك، تُقرأ محليًا كل 10 ثوانٍ تقريبًا وتظهر في تطبيق Eve وتطبيقات HomeKit الأخرى التي تقرؤها. تطبيق المنزل من Apple يخلو من عرض أرقام الكهرباء. يبدأ عدّ الاستهلاك من لحظة تفعيل الخيار.
- **المخفّت يظهر باسمه وحده**، دون إضافة «Light 1» بعده.
- **يمكن إعطاء كل جزء كلمته** من خيارات الجهاز، للجهاز الذي يصفه الحساب وصفًا ناقصًا: اكتب «USB» بجانب الجزء، أو اترك الخانة فارغة للجزء الذي يحمل اسم الجهاز وحده.

## 0.1.0-beta.2

The code to scan can now be read by the Tuya app. Nothing to set, and your settings are kept.

- **The code to scan was cut off** at its right and bottom edges on the settings page, so the Tuya and Smart Life apps could not read it. It is now drawn whole, larger, with a white margin around it.

**بالعربية**

صار تطبيق Tuya يقرأ رمز المسح. لا تحتاج إعداد شيء، وتبقى إعداداتك كما هي.

- **كان رمز المسح مقطوعًا** من حافتيه اليمنى والسفلى في صفحة الإعدادات، فتعذّرت قراءته على تطبيقي Tuya و Smart Life. يُرسم الآن كاملًا وبحجم أكبر وحوله هامش أبيض.

## 0.1.0-beta.1

The first trial release: link your Tuya or Smart Life account once by scanning a code, and your plugs, switches and dimmers are in Apple Home with local control.

- **Account link with no developer account.** Type the User Code shown in the Tuya or Smart Life app, scan the code the settings page shows, and confirm in the app. Your password is never asked for.
- **Your devices are brought for you.** Names, rooms, kinds, data points and the local key of each device come from the account; nothing is typed per device. A progress bar shows the four stages: account, devices, network, match.
- **Local control.** Commands and state go directly between Homebridge and the device on your home network (Tuya protocol 3.1 to 3.5). A change made at the device or in the app shows in Apple Home at once.
- **Addresses are found and followed.** Each device is found by listening on the network; an IP address that changes is followed. A device on another network can be given a fixed address in its options.
- **Plugs, sockets with several switches or USB, wall switches, dimmers and simple lights.** A socket with a USB port opens on round buttons, like a power strip, one for the socket and one for the USB port; each is named after the device.
- **"Inching" (auto-off) as an optional switch (trial).** Turns the feature on and off; the time stays as set in the Tuya app.
- **"No Response" when a device stops answering** for more than 20 seconds, and back by itself when it returns.
- **Its own space.** Its own platform name, child bridge, accessory IDs and storage folder. Another Tuya plugin's settings are read only when you press the button for it, and never written.
- **Settings page in English and Arabic**, with options under each device, removal with confirmation, and "Delete this plugin's data".

**بالعربية**

أول إصدار تجريبي: اربط حسابك في Tuya أو Smart Life مرة واحدة بمسح رمز، فتظهر مقابسك ومفاتيحك ومخفّتاتك في تطبيق المنزل بتحكم محلي.

- **ربط الحساب بدون حساب مطور.** اكتب رمز المستخدم الظاهر في تطبيق Tuya أو Smart Life، وامسح الرمز الذي تعرضه صفحة الإعدادات، ثم أكّد في التطبيق. كلمة المرور تبقى عندك دائمًا.
- **تُجلب أجهزتك عنك.** تأتي الأسماء والغرف والأنواع ونقاط البيانات والمفتاح المحلي لكل جهاز من الحساب، دون إدخال لكل جهاز. شريط تقدم يعرض المراحل الأربع: الحساب، الأجهزة، الشبكة، المطابقة.
- **تحكم محلي.** الأوامر والحالة تنتقل مباشرة بين Homebridge والجهاز على شبكة بيتك (بروتوكول Tuya من 3.1 إلى 3.5). التغيير من الجهاز نفسه أو من التطبيق يظهر في تطبيق المنزل فورًا.
- **العناوين تُكتشف وتُتابع.** يُعثر على كل جهاز بالاستماع على الشبكة، وإذا تغيّر عنوان IP تتبعه الإضافة. الجهاز الموجود على شبكة أخرى يمكن إعطاؤه عنوانًا ثابتًا من خياراته.
- **المقابس، والمقابس بعدة مفاتيح أو بمنفذ USB، والمفاتيح الجدارية، والمخفّتات والمصابيح البسيطة.** المقبس الذي فيه منفذ USB يُفتح على أزرار دائرية مثل مشترك الكهرباء، زر للمقبس وزر لمنفذ USB، ويبدأ اسم كل زر باسم الجهاز.
- **الإيقاف التلقائي (Inching) مفتاحًا اختياريًا (تجريبي).** يفعّل الميزة ويوقفها، وتبقى المدة كما ضُبطت في تطبيق Tuya.
- **«لا يستجيب» عند توقف الجهاز عن الرد** أكثر من 20 ثانية، ويعود بنفسه عند رجوعه.
- **مساحة خاصة بها.** اسم منصة خاص وجسر فرعي خاص ومعرّفات ملحقات خاصة ومجلد تخزين خاص. إعدادات إضافات Tuya الأخرى تُقرأ عند ضغط الزر فقط، وتبقى دون أي كتابة فيها.
- **صفحة الإعدادات بالعربية والإنجليزية**، مع الخيارات تحت كل جهاز، والإزالة بتأكيد، و«حذف بيانات هذه الإضافة».
