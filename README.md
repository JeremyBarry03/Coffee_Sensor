**Brew**

Jeremy Barry and Sam Harrington

DATA 440, Automation and Workflows, William and Mary, Fall 2026

**Why we did this**

Both Jeremy and Sam wanted to get into hardware. Neither had much experience with it. Around the same time, our roommate Cooper got a new coffee machine and said it was one of the best machines there is. That gave us a question to work on: what makes a good cup of coffee, and can we measure it?

We wanted to make a device that collects information from a cup, sends it to an app and keeps track of it over time. The longer term idea was to use those records to understand what makes a cup better. We started with a lot of ideas, including pH, caffeine, aroma and color. Those measurements could help describe acidity, roast, bitterness and other things people notice in coffee.

Cost narrowed the project down. We chose sensors we could afford and build with. The final device measures temperature, light and electrical conductivity. The TDS probe gives us a conductivity reading that can be used as a rough indicator of dissolved material. It does not identify what those materials are.

**What we made**

Brew is a handheld coffee sensor and an iPhone app. The device reads the sensors together. The phone receives readings over Bluetooth. A user can save one, name the cup, rate it from 1 to 10 and add notes about how it was made. Saved cups can be viewed over time and compared.

Without the device, someone would have to use separate sensors, write down each measurement and move the results into a spreadsheet before looking for patterns. Brew puts those measurements together in one workflow.

The project also has a USB path for collecting and importing readings, and a Python API and PostgreSQL database for saved samples. The app gives the readings a place to go and makes them easier to review.

**The device**

The device uses a Seeed Studio XIAO ESP32-C3 and three sensors:

- The DS18B20 measures temperature.
- The TSL2591 measures broadband light and infrared light reaching the sensor. It is a light-intensity sensor, not the color sensor we originally planned.
- The SEN0244 measures electrical conductivity and sends an analog voltage to the board. Brew reports the raw ADC count and millivolts.

We first laid out the parts on a breadboard, then soldered the connections together. The original plan included a color sensor, but it was damaged during soldering and we left it out of the final build. We also removed the LEDs. Using the room's light simplified the wiring and meant fewer parts to solder. It also made the readings more sensitive to where the device and cup are placed.

The finished circuit is wrapped with electrical tape to help keep connections from touching. We also designed a handheld enclosure in Fusion 360. These show the physical build and the enclosure design:

docs/photos/device.jpg

docs/photos/enclosure-design.png

The project is powered over USB for now. Battery power is something we may add later.

**The app and data flow**

You can see the path from the sensors to the app and database here:

docs/workflow.png

The firmware sends newline-delimited JSON readings over USB or Bluetooth. A Bluetooth reading can arrive in pieces, so the app waits until it has a complete line before updating the Live screen. When a user saves a cup, the app sends the selected reading to the Python API. The API validates and stores it in PostgreSQL. History shows saved cups, and Compare puts two cups next to each other.

A person still chooses when to take a reading, names the cup and decides how much they liked it. Sensor readings, transfer, storage and display are handled by the project. This turns several manual steps into one repeatable workflow.

The app demo is in docs/videos/brew.mp4. It shows readings arriving over Bluetooth, saving a cup, adding a rating and note, and comparing cups in History.

**Testing and what we found**

We tried full-strength coffee, coffee mixed with an equal amount of water, and water to get reference readings. This gave us a starting point for comparing the samples. It is a project calibration based on our own reference cups, not a lab measurement of the coffee's actual chemical content.

In one comparison, Brew showed a higher TDS estimate for coffee from Commons Dining than for the coffee from Cooper's machine. We suspect more particles may have made it through the Commons Dining coffee filter, but the device cannot identify particles or prove that this is why the readings differed.

The room light affected the light readings more than we expected. Moving a cup or changing the surrounding light can change the result. Comparisons are most useful when the cup, sensor position and lighting stay the same.

We also checked that USB and Bluetooth carried the same readings. On December 2, we recorded nine readings over USB and eight over Bluetooth. The eight records captured by both methods matched across all nine sensor fields.

To check that the conductivity probe responded to liquid, we compared readings before and after putting its tip in room-temperature tap water. The dry probe was around 7 to 13 millivolts. In the water capture, readings rose to about 381 to 395 millivolts. The graph and capture are here:

docs/readings/tap-water.svg

docs/readings/tap-water.jsonl

The two coffee samples we compared in the app are shown here:

docs/photos/compare.jpg

We also saved a water sample in the app. Its note was “Cold and delicious.”

docs/photos/water.jpg

**Reproducing the project**

The repository includes the firmware, app, Python API, database workflow and sample sensor captures. A new user can run a demo without the device, or follow docs/setup.txt to configure the API and database, connect the sensor, and build the iPhone app in Xcode.

For the Python environment, the project uses uv. From the repository folder, run:

uv sync --locked

The saved USB, Bluetooth and tap-water readings in docs/readings can be used to repeat the data conversion and compare the records. The tap-water example above converts a saved capture. Setup instructions also explain how to import JSON Lines or feed live USB readings into the database.

The importer checks each JSON line against the expected sensor fields. It logs rejected lines and returns an error status if a line is invalid, so malformed data is visible instead of silently becoming a saved brew. The device can also send a null conductivity reading when temperature is unavailable or above its 55 degree Celsius cutoff.

**Limits and what we would change**

The device measures three useful signals, but those signals do not tell the whole story of a cup. Temperature is direct. The TSL2591 measures light and infrared, not color. The SEN0244 measures conductivity. Its millivolt reading is not a laboratory TDS result, and the probe does not identify the dissolved substances.

The app's TDS percentage is an estimate based on reference samples and a dilution assumption. It should be used to compare cups made and measured under similar conditions, not as a verified chemical concentration. Room lighting, cup placement and sensor settings also need to stay consistent for light comparisons.

If we built another version, we would protect the optical sensor during assembly, make a more secure enclosure and keep the lighting and cup position fixed. A more controlled way to calibrate the conductivity readings would also make comparisons stronger.

**How to use the app**

With no device, open Live and tap Create demo sample twice. Give the cups different names, then open History to rate them and Compare to view them together. Demo samples are simulated.

With the device, build and run the app on an iPhone in Xcode. Plug the board into USB power, open Live and tap Connect sensor. When readings appear, tap Save sample and name the cup. History shows saved cups. The API needs to be running for saving and browsing saved samples.

**Who did what**

Sam picked the sensors, wired and soldered the device, and worked on the ML for 'perfect cup of coffee'. Jeremy worked on the app, Bluetooth connection, database and graphs.

