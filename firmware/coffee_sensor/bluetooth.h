#pragma once

#include <stddef.h>

void startBluetooth();
void publishReading(const char *reading, size_t length);
